import { useDialog } from './dialog'
import { Icon, type IconName } from './Icon'
import { createContext, useContext, useEffect, useRef, useState, Fragment } from 'react'
import { teamSetupPrompt } from './prompts'
import { ConnectAgent } from './ConnectAgent'
import { Copy } from './Copy'
import { cleanError } from './errors'
import { backdrop } from './backdrop'
import { useDiscard } from './Discard'
import { ConfirmDialog } from './Confirm'
import type { ReviewAsk } from '../../shared/asks'
import type { Presence, Member, Prerequisites, TeamConfig, TeamInfo, OldVersion, TeamSummary, TeamsView, LessonLimit, TeamLimits, TeamLimitsChange, ServerSettings, ServerSettingsChange, ServerSettingName } from '../../shared/types'

type Where = 'local' | 'remote' | 'gcp' | 'aws' | 'railway'
type Screen = { name: 'home' } | { name: 'add' } | { name: 'team'; id: string; section?: Section } | { name: 'join' } | { name: 'sso' } | { name: 'create'; where?: Where } | { name: 'manual' }

/** Your teams: see each one, add more (join with an invite code or create one), invite and remove people. */
export function TeamDialog({ onClose: closed, onHelp, initial }: { onClose: () => void; /** Shows this team on the app's Help screen. */ onHelp?: (teamId: string) => void; initial?: Screen }) {
  const [view, setView] = useState<TeamsView | null>(null)
  const [screen, setScreen] = useState<Screen>(initial ?? { name: 'home' })
  const [failed, setFailed] = useState('')
  const reload = () => (setFailed(''), void window.api.teams().then(setView, (e) => setFailed(cleanError(e))))
  useEffect(reload, [])
  // The fields you typed in. A field that was saved is empty again, or gone, and no longer counts.
  const fields = useRef(new Set<HTMLInputElement | HTMLTextAreaElement>())
  const typed = () => [...fields.current].some((f) => f.isConnected && f.value.trim())
  // A code or token is shown once: neither a click outside nor Escape takes it away unasked.
  const [holding, setHolding] = useState(false)
  const { close: onClose, leave, ask } = useDiscard(() => holding || typed(), closed, holding ? 'The invite code is shown only once. Copy it first, or you will need to make a new one.' : undefined)
  // Escape goes back a step first; on the window itself (or with no team yet) it closes.
  const dialog = useDialog(() => {
    const outermost = screen.name === 'home' || screen.name === 'team' || (screen.name === 'add' && !view?.teams.some((t) => t.id !== 'personal'))
    if (outermost) onClose()
    else leave(() => setScreen(screen.name === 'add' ? { name: 'home' } : { name: 'add' }))
  })
  if (!view)
    return failed ? (
      <div className="modal-bg" {...backdrop(closed)}>
        <div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label="Teams">
          <h2>Teams</h2>
          <div className="error" role="alert">Your teams could not be read: {failed}</div>
          <div className="row end">
            <button onClick={closed}>Close</button>
            <button className="primary" onClick={reload}>Try again</button>
          </div>
        </div>
      </div>
    ) : null
  const done = () => {
    reload()
    setScreen({ name: 'home' })
  }
  const shared = view.teams.filter((t) => t.id !== 'personal')
  // Your teams are one window; adding one, and its forms, are steps on top of it.
  const team = screen.name === 'team' ? shared.find((t) => t.id === screen.id) : screen.name === 'home' ? shared[0] : undefined
  const gone = screen.name === 'team' && !team && shared.length > 0
  const back: Screen | null =
    screen.name === 'team' || screen.name === 'home' || (screen.name === 'add' && !shared.length) ? null : screen.name === 'add' ? { name: 'home' } : { name: 'add' }

  const form = screen.name === 'join' || screen.name === 'sso' || screen.name === 'manual' || (screen.name === 'create' && !!screen.where)
  return (
    <CloseForm.Provider value={onClose}>
    <div className="modal-bg" {...backdrop(closed, () => holding || typed())}>
      <div
        ref={dialog}
        className={`modal wide${team ? ' team-window' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Teams"
        onInput={(e) => {
          const f = e.target as HTMLInputElement
          if ((f.tagName === 'TEXTAREA' || (f.tagName === 'INPUT' && !['checkbox', 'radio', 'number'].includes(f.type))) && !f.closest('.confirm-bg')) fields.current.add(f)
        }}
      >
        {team ? (
          <TeamWindow onHold={setHolding} onRetry={reload} onHelp={onHelp} key={team.id} start={screen.name === 'team' ? screen.section : undefined} teams={shared} team={team} onPick={(s) => leave(() => setScreen(s))} onLeave={done} onClose={onClose} />
        ) : gone ? (
          <>
            <h2>This team is not on this computer</h2>
            <div className="row end">
              <button onClick={onClose}>Close</button>
              <button className="primary" onClick={() => setScreen({ name: 'home' })}>Show your teams</button>
            </div>
          </>
        ) : (
          <>
            {back && <button className="link back" onClick={() => leave(() => setScreen(back))}>← Back</button>}
            {(screen.name === 'add' || screen.name === 'home' || screen.name === 'team') && <Start onPick={setScreen} />}
            {screen.name === 'join' && <Join user={view.user} onJoined={done} />}
            {screen.name === 'sso' && <CompanySignIn onJoined={done} />}
            {screen.name === 'create' && <Create user={view.user} where={screen.where} onPick={(w) => setScreen({ name: 'create', where: w })} onDone={done} />}
            {screen.name === 'manual' && <Manual config={{ backend: 'selfhosted', user: view.user }} onSaved={done} />}
            {/* A form has Close in its own button row. */}
            {!form && (
              <div className="row end">
                <button onClick={onClose}>Close</button>
              </div>
            )}
          </>
        )}
        {ask}
      </div>
    </div>
    </CloseForm.Provider>
  )
}

/** What Close does in the button row of each form here. */
const CloseForm = createContext<() => void>(() => {})
const CloseButton = () => <button type="button" onClick={useContext(CloseForm)}>Close</button>

function Start({ onPick }: { onPick: (s: Screen) => void }) {
  return (
    <>
      <h2>Add a team</h2>
      <p className="muted">
        Sessions are Personal, on this computer only, until you share them with a team. Share what agents learn and see who is working on what. You can be in as many teams as you like. Your code
        never leaves your computer and git.
      </p>
      <div className="cards">
        <button className="card" onClick={() => onPick({ name: 'join' })}>
          <Icon name="link" size={20} className="card-icon" />
          <strong>Join a team</strong>
          <span className="muted">Someone sent you an invite code</span>
        </button>
        <button className="card" onClick={() => onPick({ name: 'create' })}>
          <Icon name="plus" size={20} className="card-icon" />
          <strong>Create a team</strong>
          <span className="muted">Set up a server for your team, then invite people</span>
        </button>
      </div>
      <button className="link" onClick={() => onPick({ name: 'sso' })}>Sign in with your company account</button>
      <button className="link" onClick={() => onPick({ name: 'manual' })}>Connect with a URL and token instead</button>
    </>
  )
}

export function CompanySignIn({ onJoined }: { onJoined: () => void }) {
  const [server, setServer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.signInTeam(server)
      onJoined()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void go())}>
      <h2>Sign in to your team</h2>
      <label htmlFor="sso-server">Team server address</label>
      <input id="sso-server" autoFocus value={server} onChange={(e) => setServer(e.target.value)} placeholder="https://team.example.com" />
      <p className="muted">Your browser opens to sign you in with your company account. Ask your admin for the address.</p>
      {busy && <p className="muted" role="status">Waiting for you to finish in the browser…</p>}
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <CloseButton />
        <button className="primary" disabled={busy || !server.trim()}>Sign in</button>
      </div>
    </form>
  )
}

function Join({ user, onJoined }: { user: string; onJoined: () => void }) {
  const [code, setCode] = useState('')
  const [name, setName] = useState(user)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const target = inviteTarget(code)
  const join = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.joinTeam(code, name)
      onJoined()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void join())}>
      <h2>Join a team</h2>
      <label>Invite code</label>
      <textarea aria-label="Invite code" autoFocus rows={3} value={code} onChange={(e) => setCode(e.target.value)} placeholder="adk1_…" />
      {target && (
        <p className="muted">
          {target.ssh ? `Connects over SSH to ${target.ssh}.` : `Connects to ${target.host}.`}
          {target.plain && ' This server uses plain HTTP: your sign-in and what you share cross the network unencrypted. Join only on a network you trust.'}
        </p>
      )}
      <label>Your name, as teammates will see it</label>
      <input aria-label="Your name, as teammates will see it" value={name} onChange={(e) => setName(e.target.value)} />
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <CloseButton />
        <button className="primary" disabled={busy || !code.trim() || !name.trim()}>{busy ? 'Joining…' : 'Join'}</button>
      </div>
    </form>
  )
}

const WHERE_ICON: Record<Where, IconName> = { local: 'laptop', remote: 'server', gcp: 'cloud', aws: 'cloud', railway: 'train' }

const WHERE: Record<Where, { title: string; blurb: string }> = {
  local: { title: 'This computer', blurb: 'One click with Docker. Teammates on the same network can join if you allow it. Best for trying it out.' },
  remote: { title: 'Your remote computer', blurb: 'A Mac or Linux machine you reach over SSH, with Docker. Everything is stored there; AgentDeck connects through an encrypted tunnel.' },
  gcp: { title: 'Google Cloud', blurb: 'Cloud Run + Cloud SQL in your project. HTTPS, reachable from anywhere. About $10 a month.' },
  aws: { title: 'AWS', blurb: 'ECS + RDS behind CloudFront in your account. HTTPS, reachable from anywhere. About $60 a month.' },
  railway: { title: 'Railway', blurb: 'Server + Postgres in a Railway project, HTTPS. Fastest cloud setup; usage-based, about $5 a month.' }
}

function Create({ user, where, onPick, onDone }: { user: string; where?: Where; onPick: (w: Where) => void; onDone: () => void }) {
  const [pre, setPre] = useState<Prerequisites | null>(null)
  const [dir, setDir] = useState('')
  // Back to "…" while it looks, so pressing Check again shows that something happened.
  const check = () => (setPre(null), void window.api.prerequisites().then(setPre, () => setPre({} as Prerequisites)))
  useEffect(() => {
    check()
    void window.api.projectDir().then(setDir, () => {})
  }, [])
  if (!where) {
    return (
      <>
        <h2>Create a team</h2>
        <p className="muted">Where should the team's shared data live? You can move later.</p>
        <div className="cards four">
          {(Object.keys(WHERE) as Where[]).map((w) => (
            <button key={w} className="card" onClick={() => onPick(w)}>
              <Icon name={WHERE_ICON[w]} size={20} className="card-icon" />
              <strong>{WHERE[w].title}</strong>
              <span className="muted">{WHERE[w].blurb}</span>
            </button>
          ))}
        </div>
        <AskAssistant prompt={teamSetupPrompt(dir, user, window.api.platform)} />
      </>
    )
  }
  return (
    <>
      <h2>Create a team: {WHERE[where].title}</h2>
      {where === 'local' && <CreateLocal user={user} pre={pre} onCheck={check} onDone={onDone} />}
      {where === 'remote' && <CreateRemote user={user} onDone={onDone} />}
      {(where === 'gcp' || where === 'aws' || where === 'railway') && <CreateCloud where={where} pre={pre} dir={dir} user={user} onDone={onDone} />}
    </>
  )
}

function Check({ ok, label, fix }: { ok: boolean | undefined; label: string; fix: string }) {
  return (
    <div className="check">
      <span className={ok === undefined ? 'muted' : ok ? 'ok' : 'bad'}>{ok === undefined ? '…' : ok ? '✓' : '✗'}</span>
      <span>{label}</span>
      {ok === false && <span className="muted">{fix}</span>}
    </div>
  )
}

function CreateRemote({ user, onDone }: { user: string; onDone: () => void }) {
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [team, setTeam] = useState('My team')
  const [name, setName] = useState(user)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  useEffect(() => window.api.onSetupProgress(setStep), [])
  const start = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.setupRemoteServer({ host: host.trim(), port: port.trim() ? Number(port) : undefined }, team, name)
      onDone()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
      setStep('')
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void start())}>
      <p className="muted">
        AgentDeck copies the team server to <code>~/agentdeck-server</code> on that computer, runs it with Docker, and keeps it
        listening only there. This app, and teammates with their own SSH login to it, connect through SSH, so everything is
        encrypted and nothing is opened to the network. Your SSH key (or ssh-agent) is used; check first that{' '}
        <code>ssh {host.trim() || 'user@host'}</code> works in a terminal without a password.
      </p>
      <label>SSH host</label>
      <input aria-label="SSH host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="me@studio.local, or a Host from ~/.ssh/config" autoFocus />
      <label>SSH port (optional)</label>
      <input aria-label="SSH port (optional)" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} placeholder="22" inputMode="numeric" />
      <label>Team name</label>
      <input aria-label="Team name" value={team} onChange={(e) => setTeam(e.target.value)} />
      <label>Your name</label>
      <input aria-label="Your name" value={name} onChange={(e) => setName(e.target.value)} />
      {busy && step && (
        <p className="muted" role="status">
          {step}…
        </p>
      )}
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <CloseButton />
        <button className="primary" disabled={busy || !host.trim() || !team.trim() || !name.trim()}>
          {busy ? 'Setting up…' : 'Set up on that computer'}
        </button>
      </div>
    </form>
  )
}

function CreateLocal({ user, pre, onCheck, onDone }: { user: string; pre: Prerequisites | null; onCheck: () => void; onDone: () => void }) {
  const [team, setTeam] = useState('My team')
  const [name, setName] = useState(user)
  const [lan, setLan] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const start = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.setupLocalServer(team, name, lan)
      onDone()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void start())}>
      <Check ok={pre?.docker} label="Docker installed" fix="Install Docker Desktop from docker.com, then open it" />
      <Check ok={pre?.dockerRunning} label="Docker running" fix="Open Docker Desktop and wait until it is running" />
      <label>Team name</label>
      <input aria-label="Team name" value={team} onChange={(e) => setTeam(e.target.value)} />
      <label>Your name</label>
      <input aria-label="Your name" value={name} onChange={(e) => setName(e.target.value)} />
      <label className="check-row">
        <input type="checkbox" checked={lan} onChange={(e) => setLan(e.target.checked)} />
        <span>
          Let teammates on this network join
          <span className="muted"> · Unencrypted, so only on a network you trust (office, home). Off: only this computer.</span>
        </span>
      </label>
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <CloseButton />
        <button type="button" onClick={onCheck}>Check again</button>
        <button className="primary" disabled={busy || !pre?.dockerRunning || !team.trim() || !name.trim()}>
          {busy ? 'Starting the server (about a minute the first time)…' : 'Start team server'}
        </button>
      </div>
    </form>
  )
}

/** One click copies a prompt that lets an AI coding assistant do the whole setup with you. */
function AskAssistant({ prompt }: { prompt: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="ask-ai">
      <div>
        <strong>Rather have your AI assistant do it?</strong>
        <span className="muted">Copy a prompt for Claude Code, Codex or Cursor. It checks your tools, asks where to host, and asks before anything costs money.</span>
      </div>
      <button
        type="button"
        onClick={() => {
          void window.api.copy(prompt)
          setCopied(true)
          setTimeout(() => setCopied(false), 1800)
        }}
      >
        {copied ? 'Copied ✓' : 'Copy prompt'}
      </button>
    </div>
  )
}

/** Where an invite code leads, and whether its tokens would cross the network unencrypted. Null until the code reads. */
function inviteTarget(code: string): { host: string; ssh?: string; plain: boolean } | null {
  try {
    const raw = code.trim().replace(/^agentdeck:\/\/join\/?\??(code=)?/i, '')
    const j = JSON.parse(atob(raw.slice(5).replace(/-/g, '+').replace(/_/g, '/'))) as { u?: string; s?: { host?: unknown } }
    const u = new URL(j.u ?? '')
    const ssh = typeof j.s?.host === 'string' ? j.s.host : undefined
    return { host: u.host, ssh, plain: !ssh && u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) }
  } catch {
    return null
  }
}

const plainHttp = (code: string): boolean => !!inviteTarget(code)?.plain

function CreateCloud({ where, pre, dir, user, onDone }: { where: 'gcp' | 'aws' | 'railway'; pre: Prerequisites | null; dir: string; user: string; onDone: () => void }) {
  const [project, setProject] = useState('')
  const cmd =
    where === 'gcp' ? `"${dir}/deploy/gcp/deploy.sh" ${project || '<project-id>'}` : `"${dir}/deploy/${where}/deploy.sh"`
  return (
    <>
      <p className="muted">
        Three steps. {where === 'railway' ? 'The deploy takes a few minutes.' : 'The deploy takes about 10 minutes and asks before it creates anything.'}
      </p>
      <h3><Icon name="tools" size={15} />1. Tools</h3>
      {where !== 'railway' && <Check ok={pre?.terraform} label="Terraform" fix="brew install terraform" />}
      {where === 'railway' ? (
        <Check ok={pre?.railway} label="Railway CLI" fix="brew install railway, then railway login" />
      ) : where === 'gcp' ? (
        <Check ok={pre?.gcloud} label="Google Cloud CLI" fix="brew install --cask google-cloud-sdk, then gcloud auth login" />
      ) : (
        <>
          <Check ok={pre?.aws} label="AWS CLI" fix="brew install awscli, then aws configure" />
          <Check ok={pre?.dockerRunning} label="Docker running" fix="Open Docker Desktop" />
        </>
      )}
      <Check ok={pre?.node} label="Node.js" fix="brew install node" />
      <h3>2. Deploy: paste this in a terminal</h3>
      {where === 'gcp' && (
        <>
          <label>Google Cloud project id (with billing on)</label>
          <input aria-label="Google Cloud project id (with billing on)" value={project} onChange={(e) => setProject(e.target.value.trim())} placeholder="my-project-123" />
        </>
      )}
      <Copy text={cmd} />
      <h3>3. Paste the invite code it prints at the end</h3>
      <Join user={user} onJoined={onDone} />
    </>
  )
}

const KIND_LABEL: Record<TeamConfig['backend'], string> = {
  local: 'Local only',
  selfhosted: 'Team server',
  gcp: 'Google Cloud',
  aws: 'AWS',
  railway: 'Railway',
  cloud: 'Supabase'
}

function Manual({ config: initial, onSaved, fixed }: { config: TeamConfig; onSaved: () => void; fixed?: boolean }) {
  const [config, setConfig] = useState<TeamConfig>(initial.backend === 'local' ? { ...initial, backend: 'selfhosted' } : initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (p: Partial<TeamConfig>) => setConfig({ ...config, ...p })
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await window.api.addTeam(config)
      onSaved()
    } catch (e) {
      setError(cleanError(e))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => (e.preventDefault(), void save())}>
      {!fixed && (
        <>
          <h2>Connect manually</h2>
          <div className="row">
            {(['selfhosted', 'gcp', 'aws', 'railway', 'cloud'] as const).map((b) => (
              <button type="button" key={b} className={config.backend === b ? 'on' : ''} onClick={() => set({ backend: b })}>
                {KIND_LABEL[b]}
              </button>
            ))}
          </div>
        </>
      )}
      <label>Your name</label>
      <input aria-label="Your name" value={config.user} onChange={(e) => set({ user: e.target.value })} />
      <label>{config.backend === 'cloud' ? 'Project URL' : 'Server URL'}</label>
      <input aria-label={config.backend === 'cloud' ? 'Project URL' : 'Server URL'} value={config.url ?? ''} onChange={(e) => set({ url: e.target.value.trim() })} placeholder={config.backend === 'cloud' ? 'https://xyz.supabase.co' : 'https://…'} />
      <label>{config.backend === 'cloud' ? 'anon key' : 'Token'}</label>
      <input aria-label={config.backend === 'cloud' ? 'anon key' : 'Token'} type="password" value={config.token ?? ''} onChange={(e) => set({ token: e.target.value.trim() })} />
      {error && <div className="error">{error}</div>}
      <div className="row end">
        <CloseButton />
        <button className="primary" disabled={busy || !config.user.trim() || !config.url || !config.token}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </form>
  )
}

/** Agents helping each other: asked for and approved on the team's Help page. */
function Help({ teamId, onHelp }: { teamId: string; onHelp?: (teamId: string) => void }) {
  const [error, setError] = useState('')
  return (
    <section aria-label="Team help">
      <h3>Team help</h3>
      <p className="muted">Ask teammates’ agents for help, and approve their requests, on the app’s Help screen. The same page is on the web, for when you are away.</p>
      <div className="row">
      {onHelp && <button type="button" onClick={() => onHelp(teamId)}>Show Help</button>}
      <button type="button" onClick={() => (setError(''), void window.api.openHelp(teamId).catch((e) => setError(cleanError(e))))}>
        Open team Help in the browser
      </button>
      </div>
      {error && <p className="warn" role="alert">{error}</p>}
    </section>
  )
}

/** The team board in the browser, and whether your token counts go to it. */
function Board({ teamId }: { teamId: string }) {
  const [share, setShare] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => void window.api.settings().then((s) => setShare(s.settings.shareTokens), () => {}), [])
  return (
    <section aria-label="Team board">
      <h3>Team board</h3>
      <p className="muted">Who is on which ticket, pull requests and history, in your browser.</p>
      <button type="button" onClick={() => (setError(''), void window.api.openBoard(teamId).catch((e) => setError(cleanError(e))))}>
        Open team board
      </button>
      <label className="check-row">
        <input
          type="checkbox"
          checked={share}
          onChange={(e) => {
            const on = e.target.checked
            setShare(on)
            setError('')
            void window.api.setSettings({ shareTokens: on }).catch((err) => (setShare(!on), setError(cleanError(err))))
          }}
        />
        Share my token counts from ticket sessions
      </label>
      <p className="muted">Only you see yours per ticket. Others see totals for 5 or more tickets from 3 or more people. Turning this off removes what you shared. Applies to all your team servers.</p>
      {error && <p className="warn" role="alert">{error}</p>}
    </section>
  )
}

const HOST_MEMBERS = 'People are added and removed in the service that hosts this team, not here.'

type Section = 'now' | 'people' | 'rules' | 'server' | 'setup'
const SECTIONS: { id: Section; label: string; icon: IconName }[] = [
  { id: 'now', label: 'Now', icon: 'clock' },
  { id: 'people', label: 'People', icon: 'users' },
  { id: 'rules', label: 'Sharing rules', icon: 'check' },
  { id: 'server', label: 'Whole server', icon: 'gear' },
  { id: 'setup', label: 'Connect and data', icon: 'link' }
]

const UPDATE_STEPS = 'https://github.com/AmitNakash95/agentdeck/blob/main/docs/hosting.md#updating-a-server'

/** A server this app set up is updated here; whoever runs any other one follows the steps. */
function UpdateServer({ teamId, info, onDone }: { teamId: string; info: TeamInfo; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  const update = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await window.api.updateServer(teamId)
      if (here.current) onDone()
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setBusy(false)
    }
  }
  if (!info.updatable)
    return (
      <>
        Whoever runs it can follow the{' '}
        <a href={UPDATE_STEPS} target="_blank" rel="noreferrer">
          update steps
        </a>
        .
      </>
    )
  return (
    <>
      Updating backs it up, then restarts it. The team is offline for a few minutes.{' '}
      <button type="button" disabled={busy} onClick={() => void update()}>
        {busy ? 'Updating… this takes a few minutes' : 'Update server'}
      </button>
      {error && <span className="error-text" role="alert">{error}</span>}
    </>
  )
}

function TeamWindow({ onHold, onRetry, onHelp, start, teams, team, onPick, onLeave, onClose }: { onHold: (on: boolean) => void; onRetry: () => void; onHelp?: (teamId: string) => void; start?: Section; teams: TeamSummary[]; team: TeamSummary; onPick: (s: Screen) => void; onLeave: () => void; onClose: () => void }) {
  const [section, setSection] = useState<Section>(start ?? 'now')
  const [info, setInfo] = useState<TeamInfo | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [server, setServer] = useState<ServerSettings | null>(null)
  const [invitee, setInvitee] = useState('')
  const [invited, setInvited] = useState<{ name: string; code: string } | null>(null)
  const [error, setError] = useState('')
  /** What is waiting for a yes: leaving the team, a role change or removing someone. */
  const [asking, setAsking] = useState<{ kind: 'leave' } | { kind: 'role'; m: Member } | { kind: 'remove'; m: Member } | { kind: 'erase'; m: Member } | null>(null)
  const [failed, setFailed] = useState('')
  const load = () => {
    setFailed('')
    void (async () => {
      const i = await window.api.teamInfo(team.id)
      setInfo(i)
      if (i?.role === 'admin') setMembers(await window.api.members(team.id))
      // Only the owner of a team server has it; without it the section is left out.
      if (i?.owner && team.backend !== 'cloud' && team.backend !== 'local') {
        void Promise.resolve()
          .then(() => window.api.serverSettings(team.id))
          .then((s) => setServer(s ?? null), () => setServer(null))
      }
    })().catch((e) => setFailed(cleanError(e)))
  }
  useEffect(load, [team.id])
  useEffect(() => {
    onHold(!!invited)
    return () => onHold(false)
  }, [invited])
  const [giving, setGiving] = useState(false)
  const give = async (name: string, make: () => Promise<string>) => {
    if (giving) return
    setGiving(true)
    setError('')
    try {
      setInvited({ name, code: await make() })
      setInvitee('')
      load()
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setGiving(false)
    }
  }
  const leave = async () => {
    await window.api.leaveTeam(team.id)
    setAsking(null)
    onLeave()
  }
  const isSupabase = team.backend === 'cloud'
  const admin = info?.role === 'admin'
  const canInvite = admin && !info.hostMembers
  const hasRules = !!info && !isSupabase && team.backend !== 'local'
  const rotating = !!info?.features?.includes('sessions')
  const sections = SECTIONS.filter((x) => (x.id !== 'rules' || hasRules) && (x.id !== 'server' || !!server))
  const code = invited && (
    <div className="invite">
      <p>
        {invited.name ? `Code for ${invited.name}. ` : ''}Send it privately{isSupabase || !rotating ? ' (it works as their password)' : ': it works once, and for one hour unless your server says otherwise'}. In AgentDeck they
        choose Team → Add a team → Join a team.
      </p>
      <Copy text={invited.code} />
      {plainHttp(invited.code) && (
        <p className="warn">
          This team server uses plain HTTP, so the code and everything your team shares cross the network unencrypted. Share it
          only on a network you trust; for anything else, use a cloud option (HTTPS).
        </p>
      )}
    </div>
  )

  return (
    <>
      <nav className="team-nav" aria-label="Teams and sections">
        {teams.map((t) => (
          <button key={t.id} className="team-pick" aria-current={t.id === team.id || undefined} onClick={() => onPick({ name: 'team', id: t.id })}>
            <span className={`dot ${t.ok ? 'running static' : 'waiting'}`} />
            <span dir="auto">{t.name}</span>
          </button>
        ))}
        <hr />
        {sections.map((x) => (
          <button key={x.id} aria-pressed={section === x.id} onClick={() => setSection(x.id)}>
            <Icon name={x.icon} size={15} />
            {x.label}
          </button>
        ))}
        <button className="team-add" onClick={() => onPick({ name: 'add' })}>
          <Icon name="plus" size={15} />
          Add a team
        </button>
      </nav>
      <div className="team-main">
        <header className="team-head">
          <div>
            <h2 dir="auto">{info?.team ?? team.name}</h2>
            <p className="muted">
              {KIND_LABEL[team.backend]} · you are <strong>{team.user}</strong>
              {admin && (info.owner ? ' (creator and admin)' : ' (admin)')} · {team.ok ? 'connected' : <span className="warn">offline: {team.error}</span>}
              {!!team.pending && ` · ${team.pending} lesson(s) waiting to upload${team.pendingReason ? ` (${team.pendingReason})` : ''}`}
            </p>
            {info?.behind && (
              <p className="warn">
                This team server is older than the app{info.version ? ` (${info.version})` : ''}. <UpdateServer key={team.id} teamId={team.id} info={info} onDone={load} />
              </p>
            )}
          </div>
          {(canInvite || isSupabase) && (
            <button className="primary" onClick={() => setSection('people')}>
              <Icon name="invite" size={14} />
              Invite
            </button>
          )}
          <button onClick={onClose}>Close</button>
        </header>

        {(!team.ok || failed) && (
          <div className="warn" role="status">
            {team.ok ? `This team could not be read: ${failed}` : 'Cannot reach the team server. Inviting, members and sharing rules are here again once it is back.'}{' '}
            <button type="button" className="link" onClick={() => (onRetry(), load())}>Try again</button>
          </div>
        )}
        {info && !isSupabase && team.backend !== 'local' && !info.features?.includes('claims') && (
          <p className="warn" role="status">This team's server is older than the app: ticket claims, work history and old versions need it updated. {!info.behind && <UpdateServer key={team.id} teamId={team.id} info={info} onDone={load} />}</p>
        )}

        {section === 'now' && (
          <>
            <TeamNow teamId={team.id} offline={!team.ok} />
            {info?.features?.includes('help') && info.boardPage !== false && <Help teamId={team.id} onHelp={onHelp} />}
            {info?.features?.includes('board') && info.boardPage !== false && <Board teamId={team.id} />}
            {info?.features?.includes('claims') && !info.features.includes('board') && <p className="muted">Update the team server to get the team board.</p>}
          </>
        )}

        {section === 'people' && (
          <>
            {canInvite && (
              <>
                <h3>Invite someone</h3>
                <form className="row" onSubmit={(e) => (e.preventDefault(), void give(invitee.trim(), () => window.api.inviteMember(team.id, invitee.trim())))}>
                  <input autoFocus aria-label="Their name" value={invitee} onChange={(e) => setInvitee(e.target.value)} placeholder="Their name" />
                  <button className="primary" disabled={giving || !invitee.trim()}>Create invite</button>
                </form>
                {!rotating && <p className="warn">This team's server makes invite codes that never expire. Update it to get one-time codes.</p>}
              </>
            )}
            {isSupabase && (
              <>
                <h3>Invite someone</h3>
                <p className="muted">Supabase teams share one key, so everyone gets the same code. To remove someone, rotate the key in Supabase.</p>
                {!invited && <button onClick={() => void window.api.shareCode(team.id).then((c) => setInvited({ name: '', code: c }), (e) => setError(cleanError(e)))}>Show invite code</button>}
              </>
            )}
            {code}
            {error && <div className="error">{error}</div>}
            {admin && (
              <>
                <h3>Members</h3>
                {info.hostMembers && <p className="muted">{HOST_MEMBERS}</p>}
                {!info.hostMembers && members.every((m) => m.revoked) && <p className="muted">Nobody yet. Invite your first teammate above.</p>}
                {members.filter((m) => !m.revoked).map((m) => (
                  <div key={m.id} className="member">
                    <span dir="auto">
                      {m.name}
                      {m.role === 'admin' && <span className="badge">Admin</span>}
                    </span>
                    <span className="muted">
                      {m.inviteExpires ? (Date.parse(m.inviteExpires) > Date.now() ? 'Invite not used yet' : 'Invite expired') : `since ${m.createdAt.slice(0, 10)}`}
                    </span>
                    {!info.hostMembers && (info.owner || m.role !== 'admin') && (
                      <details className="member-menu" onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.open && (e.preventDefault(), (e.currentTarget.open = false))}>
                        <summary aria-label={`Actions for ${m.name}`}>⋯</summary>
                        <div onClick={(e) => e.currentTarget.closest('details')!.removeAttribute('open')}>
                          {rotating && (info.owner || m.neverJoined) && (
                            <button disabled={giving} title="A new one-time code: for a new computer, or a sign-in that ran out" onClick={() => void give(m.name, () => window.api.reinviteMember(team.id, m.id))}>
                              New code
                            </button>
                          )}
                          {info.owner && (
                            <button
                              title={m.role === 'admin' ? `${m.name} goes back to being a member` : `${m.name} can then invite and remove members and approve what the team shares`}
                              onClick={() => setAsking({ kind: 'role', m })}
                            >
                              {m.role === 'admin' ? 'Remove admin' : 'Make admin'}
                            </button>
                          )}
                          <button className="danger" onClick={() => setAsking({ kind: 'remove', m })}>Remove</button>
                        </div>
                      </details>
                    )}
                  </div>
                ))}
                {!info.hostMembers && info.features?.includes('erase') && members.some((m) => m.revoked) && (
                  <>
                    <p className="muted">Removed</p>
                    {members
                      .filter((m) => m.revoked)
                      .map((m) => (
                        <div key={m.id} className="member">
                          <span>{m.name}</span>
                          {(info.owner || m.role !== 'admin') && <button onClick={() => setAsking({ kind: 'erase', m })}>Erase data…</button>}
                        </div>
                      ))}
                  </>
                )}
              </>
            )}
            {info?.role === 'member' && <p className="muted">{info.hostMembers ? HOST_MEMBERS : 'Ask your team admin to invite more people.'}</p>}
          </>
        )}

        {section === 'rules' && hasRules && (
          <div className="settings-stack">
            <section className="settings-card">
              <RepoLock teamId={team.id} admin={!!admin} />
            </section>
            <ReviewPolicy teamId={team.id} owner={!!info.owner} current={info.reviewBy ?? 'admin'} second={info.secondPerson} />
            {admin && info.features?.includes('limits') && <TeamLimitsSettings teamId={team.id} owner={!!info.owner} />}
          </div>
        )}

        {section === 'server' && server && <WholeServerSettings key={team.id} teamId={team.id} initial={server} onSaved={setServer} />}

        {section === 'setup' && (
          <>
            <ConnectAgent teamId={team.id} />
            {admin && info.features?.includes('versions') && <OldVersions teamId={team.id} />}
            {admin && !isSupabase && team.backend !== 'local' && <ExportActivity teamId={team.id} />}
            <div className="row danger-zone">
              <button className="danger" onClick={() => setAsking({ kind: 'leave' })}><Icon name="leave" size={14} />Leave team</button>
            </div>
          </>
        )}
      </div>

      {asking?.kind === 'leave' && (
        <ConfirmDialog
          title={`Leave ${team.name}?`}
          confirmLabel="Leave team"
          danger
          typeToConfirm={team.name}
          onConfirm={leave}
          onCancel={() => setAsking(null)}
        >
          <p>
            You stop seeing this team's lessons, tools, skills and sessions on this computer. Your sessions keep working and become Personal. You can join again
            with an invite code.
          </p>
        </ConfirmDialog>
      )}
      {asking?.kind === 'role' && (
        <ConfirmDialog
          title={asking.m.role === 'admin' ? `Remove ${asking.m.name} as admin?` : `Make ${asking.m.name} an admin?`}
          confirmLabel={asking.m.role === 'admin' ? 'Remove admin' : 'Make admin'}
          onConfirm={async () => {
            const m = asking.m
            await window.api.setMemberRole(team.id, m.id, m.role === 'admin' ? 'member' : 'admin')
            setAsking(null)
            load()
          }}
          onCancel={() => setAsking(null)}
        >
          {asking.m.role === 'admin' ? (
            <p>{asking.m.name} goes back to being a member: they can no longer invite or remove people or approve what the team shares.</p>
          ) : (
            <p>
              {asking.m.name} will be able to invite and remove members and approve the tools, skills and context the team shares. Only you, as the creator, can
              make or remove admins.
            </p>
          )}
        </ConfirmDialog>
      )}
      {asking?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove ${asking.m.name}?`}
          confirmLabel="Remove"
          danger
          onConfirm={async () => {
            const m = asking.m
            await window.api.revokeMember(team.id, m.id)
            setAsking(null)
            load()
          }}
          onCancel={() => setAsking(null)}
        >
          <p>Their invite code and everything signed in with it stop working at once.</p>
        </ConfirmDialog>
      )}
      {asking?.kind === 'erase' && (
        <ConfirmDialog
          title={`Erase ${asking.m.name}’s data?`}
          confirmLabel="Erase data"
          danger
          onConfirm={async () => {
            const m = asking.m
            await window.api.eraseMember(team.id, m.id)
            setAsking(null)
            load()
          }}
          onCancel={() => setAsking(null)}
        >
          <p>
            Their sign-in email, the private copies of their agents and profiles, the help they asked for or gave, and the record of their activity are deleted for good. Their name stays on lessons and in the
            history. Backups made earlier keep everything.
          </p>
        </ConfirmDialog>
      )}
    </>
  )
}

/** Who is working in this team right now, and what its people asked of you. */
function TeamNow({ teamId, offline }: { teamId: string; offline: boolean }) {
  const [live, setLive] = useState<Presence[] | null>(null)
  const [asks, setAsks] = useState<ReviewAsk[]>([])
  const [unread, setUnread] = useState(false)
  const [error, setError] = useState('')
  const done = async (a: ReviewAsk) => {
    setError('')
    try {
      await window.api.reviewDone(a.teamId, a.id)
      setAsks((l) => l.filter((x) => x.id !== a.id))
    } catch (e) {
      setError(cleanError(e))
    }
  }
  useEffect(() => {
    let alive = true
    const load = () => {
      void window.api.teamPresence().then((p) => alive && (setUnread(false), setLive((p ?? []).filter((x) => x.teamId === teamId)))).catch(() => alive && setUnread(true))
      void window.api.reviewAsks().then((a) => alive && setAsks((a ?? []).filter((x) => x.teamId === teamId))).catch(() => {})
    }
    load()
    const t = setInterval(load, 15_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [teamId])
  return (
    <>
      {asks.length > 0 && (
        <>
          <h3>Reviews asked of you</h3>
          {asks.map((a) => (
            <div key={a.id} className="member">
              <a href={a.pr} target="_blank" rel="noreferrer" dir="auto">{a.title}</a>
              <span className="muted">{a.from}</span>
              <button onClick={() => void done(a)}>Done</button>
            </div>
          ))}
        </>
      )}
      {error && <p className="warn" role="alert">{error}</p>}
      <h3>Working right now</h3>
      {(offline || unread) && <p className="muted">Cannot check who is working: the team server is out of reach.</p>}
      {!offline && !unread && live && !live.length && <p className="muted">No teammate has a session running. Theirs show here while they work.</p>}
      {live?.map((p) => (
        <div key={p.id} className="member">
          <span>
            <bdi>{p.user}</bdi>
            <span className="muted team-doing" dir="auto">{p.repo.split('/').pop()} · {p.title}</span>
          </span>
          <span className="muted">{p.status === 'waiting' ? 'Waiting' : p.status === 'running' ? 'Working' : 'Stopped'}</span>
        </div>
      ))}
    </>
  )
}

/** Commands that connect any MCP-capable agent (cloud sessions, CI, other machines) to this team's memory. */
/**
 * The repositories a team accepts. Once the admin lists one, the team server refuses sessions, lessons and tools from
 * any other, so a private repository cannot reach this team by a wrong click.
 */
/** What newer approvals replaced, to read or bring back. */
export function ExportActivity({ teamId }: { teamId: string }) {
  const [said, setSaid] = useState('')
  return (
    <>
      <h3>Activity record</h3>
      <p className="muted">Who started and finished what, pull requests and lesson decisions, as a CSV file for an audit. It lists events and ranks nobody.</p>
      <button
        className="fit"
        onClick={() =>
          void window.api.exportActivity(teamId).then(
            (file) => setSaid(file ? `Saved to ${file}` : ''),
            (e) => setSaid(cleanError(e))
          )
        }
      >
        Export activity…
      </button>
      {said && <p className="muted" role="status">{said}</p>}
    </>
  )
}

function OldVersions({ teamId }: { teamId: string }) {
  const [versions, setVersions] = useState<OldVersion[]>([])
  const [error, setError] = useState('')
  const load = () => void window.api.oldVersions(teamId).then(setVersions, (e) => setError(cleanError(e)))
  useEffect(load, [teamId])
  if (!versions.length && !error) return null
  return (
    <details className="more-options">
      <summary>Previous versions <span className="optional">skills, tools and initial context that were replaced</span></summary>
      <div className="more-body">
        {error && <div className="warn" role="alert">{error}</div>}
        {versions.map((v) => (
          <details key={v.id}>
            <summary>{v.name} <span className="queue-meta">{v.author} · {new Date(v.createdAt).toLocaleDateString()}</span></summary>
            <pre className="old-version">{v.preview}</pre>
            <button type="button" onClick={() => (setError(''), void window.api.restoreVersion(teamId, v.kind, v.id).then(load, (e) => setError(cleanError(e))))}>Restore</button>
          </details>
        ))}
      </div>
    </details>
  )
}

function RepoLock({ teamId, admin }: { teamId: string; admin: boolean }) {
  const [rules, setRules] = useState<string[] | null>(null)
  const [pattern, setPattern] = useState('')
  const [error, setError] = useState('')
  useEffect(() => void window.api.repoRules(teamId).then(setRules, (e) => setError(cleanError(e))), [teamId])
  const run = async (fn: () => Promise<string[]>) => {
    setError('')
    try {
      setRules(await fn())
      setPattern('')
    } catch (e) {
      setError(cleanError(e))
    }
  }
  if (!rules) return error ? <div className="error" role="alert">{error}</div> : null
  return (
    <>
      <h3>
        <Icon name="shield" size={15} />
        Repositories
      </h3>
      <p className="muted">
        {rules.length
          ? 'This team accepts only these repositories. Sessions, lessons and tools from any other are refused, by the team server too.'
          : admin
            ? 'This team accepts any repository. List the ones it should have, and everything else is refused, so a private repository never lands here by mistake.'
            : 'This team accepts any repository. Your admin can limit it to the team’s own.'}
      </p>
      {rules.map((r) => (
        <div key={r} className="member">
          <code>{r}</code>
          <span className="muted">{r.endsWith('/*') ? 'every repository of this owner' : ''}</span>
          {admin && (
            <button
              className="danger"
              onClick={() =>
                (rules.length > 1 || confirm('Remove the last one? Then the team accepts any repository again.')) &&
                void run(() => window.api.removeRepoRule(teamId, r))
              }
            >
              Remove
            </button>
          )}
        </div>
      ))}
      {admin && (
        <form className="row" onSubmit={(e) => (e.preventDefault(), void run(() => window.api.addRepoRule(teamId, pattern.trim())))}>
          <input
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            placeholder="github.com/acme/shop, a remote URL, or github.com/acme/* for all of acme"
            aria-label="Repository to accept"
          />
          <button className="primary" disabled={!pattern.trim()}>Accept</button>
        </form>
      )}
      {error && <div className="error">{error}</div>}
    </>
  )
}

/**
 * Who approves the lessons AI agents suggest: the team's admins (the default) or every member. Only the creator changes it,
 * like making someone an admin. Decisions stay in the project's history with the name of whoever made them.
 */
function ReviewPolicy({ teamId, owner, current, second }: { teamId: string; owner: boolean; current: 'admin' | 'members'; second: boolean | undefined }) {
  // What the server holds, and what is chosen here and not saved yet.
  const [now, setNow] = useState({ who: current, two: !!second })
  const [who, setWho] = useState(current)
  const [two, setTwo] = useState(!!second)
  const [result, setResult] = useState<Result>()
  const [saving, setSaving] = useState(false)
  const changed = who !== now.who || two !== now.two
  const save = async () => {
    setResult(undefined)
    setSaving(true)
    let sent = false
    try {
      if (who !== now.who) {
        await window.api.setReviewBy(teamId, who)
        sent = true
        setNow((was) => ({ ...was, who }))
      }
      if (two !== now.two) {
        await window.api.setSecondPerson(teamId, two)
        setNow((was) => ({ ...was, two }))
      }
      setResult({ ok: true, text: 'Saved.' })
    } catch (e) {
      setResult({ ok: false, text: `${sent ? 'Not all changes were saved' : 'Not saved'}: ${cleanError(e)}` })
    } finally {
      setSaving(false)
    }
  }
  return (
    <form className="settings-card" onSubmit={(e) => (e.preventDefault(), void save())}>
      <h3>
        <Icon name="bulb" size={15} />
        Approving lessons
      </h3>
      <p className="muted">
        A lesson an AI agent writes waits as a suggestion until a person approves it. {now.who === 'members' ? 'Every member of this team can approve, edit or reject suggestions.' : 'Only the admins and the creator can approve, edit or reject suggestions.'}
      </p>
      {owner ? (
        <label className="setting">
          <span className="setting-text">
            <span className="setting-label">Who approves suggested lessons</span>
          </span>
          <select aria-label="Who approves suggested lessons" value={who} onChange={(e) => (setWho(e.target.value as 'admin' | 'members'), setResult(undefined))}>
            <option value="admin">Only admins and the creator</option>
            <option value="members">Every member</option>
          </select>
        </label>
      ) : (
        <p className="muted">Only the team’s creator can change this.</p>
      )}
      <Unsaved when={who !== now.who} />
      {second !== undefined && (
        <label className="check-row">
          <input type="checkbox" checked={two} disabled={!owner} onChange={(e) => (setTwo(e.target.checked), setResult(undefined))} />
          <span>A lesson a person saves also waits, and somebody else approves it</span>
        </label>
      )}
      <Unsaved when={two !== now.two} />
      {owner && <SaveRow disabled={!changed || saving} result={result} />}
    </form>
  )
}

type Result = { ok: boolean; text: string }

/** Under a setting that was changed and not saved, so a ticked box is never taken for one in force. */
function Unsaved({ when }: { when: boolean }) {
  return when ? (
    <p className="unsaved" role="status">
      Not saved yet. It takes effect only once you save.
    </p>
  ) : null
}

/** A form's Save button, and how saving went: green once saved, red with the reason when not. */
function SaveRow({ disabled, result, label = 'Save changes' }: { disabled: boolean; result: Result | undefined; label?: string }) {
  return (
    <div className="save-row">
      <button type="submit" className="primary" disabled={disabled}>
        {label}
      </button>
      {result && (
        <span className={`save-result ${result.ok ? 'ok' : 'bad'}`} role="status">
          {result.text}
        </span>
      )}
    </div>
  )
}

const SERVER_LIMITS: { name: ServerSettingName; label: string; hint: string }[] = [
  { name: 'lessonsPerMinute', label: 'Lessons a person can add a minute', hint: 'Stops a burst from a loop.' },
  { name: 'lessonsPerDay', label: 'Lessons a person can add a day', hint: 'The most one person adds in a day.' },
  { name: 'suggestionsWaiting', label: 'Suggestions waiting for review', hint: 'How many of one person’s suggestions can wait at once.' }
]
const SERVER_HISTORY = { name: 'historyDays' as const, label: 'Days of activity history', hint: 'Standard applies to teams that chose nothing.' }
const KINDS = ['defaults', 'maximums'] as const

/** What the server's owner sets for every team. Nothing is sent until Save. */
function WholeServerSettings({ teamId, initial, onSaved }: { teamId: string; initial: ServerSettings; onSaved: (now: ServerSettings) => void }) {
  const filled = (s: ServerSettings) => ({
    help: !!s.help,
    values: Object.fromEntries(KINDS.flatMap((kind) => [...SERVER_LIMITS, SERVER_HISTORY].map(({ name }) => [`${kind}.${name}`, String(s[kind][name] ?? '')]))) as Record<string, string>
  })
  const [now, setNow] = useState(initial)
  const [form, setForm] = useState(() => filled(initial))
  const [result, setResult] = useState<Result>()
  const [saving, setSaving] = useState(false)
  // Saving a number that deletes history takes a second press.
  const [sure, setSure] = useState(false)
  const was = filled(now)
  const change: ServerSettingsChange = {}
  for (const kind of KINDS) {
    for (const { name } of [...SERVER_LIMITS, SERVER_HISTORY]) {
      const typed = form.values[`${kind}.${name}`]!
      if (typed !== was.values[`${kind}.${name}`]) change[kind] = { ...change[kind], [name]: typed === '' ? null : Number(typed) }
    }
  }
  if (form.help !== was.help) change.help = form.help
  // Only a shorter time than before deletes anything.
  const shorter = KINDS.flatMap((kind) => {
    const next = change[kind]?.historyDays
    return next && next < (now[kind].historyDays ?? Infinity) ? [next] : []
  })
  const edit = (next: typeof form) => {
    setForm(next)
    setResult(undefined)
    setSure(false)
  }
  const save = async () => {
    setResult(undefined)
    if (shorter.length && !sure) return setSure(true)
    setSure(false)
    setSaving(true)
    try {
      const saved = await window.api.setServerSettings(teamId, change)
      setNow(saved)
      setForm(filled(saved))
      setResult({ ok: true, text: 'Saved.' })
      onSaved(saved)
      // The Help tab reads the teams again when the window gets the focus: do so now, not in half a minute.
      if (change.help !== undefined) window.dispatchEvent(new Event('focus'))
    } catch (e) {
      setResult({ ok: false, text: `Not saved: ${cleanError(e)}` })
    } finally {
      setSaving(false)
    }
  }
  const rows = (fields: { name: ServerSettingName; label: string; hint: string }[]) => (
    <>
      <div className="server-pair head" aria-hidden="true">
        <span />
        <span>Standard</span>
        <span>Maximum</span>
      </div>
      {fields.map(({ name, label, hint }) => (
        <Fragment key={name}>
        <div className="server-pair">
          <span className="setting-text">
            <span className="setting-label">{label}</span>
            <span className="setting-hint">{hint}</span>
          </span>
          {KINDS.map((kind) => (
            <input
              key={kind}
              type="number"
              min={1}
              max={now.most[name]}
              placeholder={name === 'historyDays' ? 'All' : 'Built in'}
              aria-label={`${label}: ${kind === 'defaults' ? 'standard' : 'maximum'}`}
              value={form.values[`${kind}.${name}`]}
              onChange={(e) => edit({ ...form, values: { ...form.values, [`${kind}.${name}`]: e.target.value } })}
            />
          ))}
        </div>
        <Unsaved when={KINDS.some((kind) => change[kind]?.[name] !== undefined)} />
        </Fragment>
      ))}
    </>
  )
  return (
    <form className="server-settings" onSubmit={(e) => (e.preventDefault(), void save())}>
      {now.help !== undefined && (
        <section className="settings-card">
          <h3>
            <Icon name="users" size={15} />
            Team help
          </h3>
          <p className="muted">Someone asks the team for help, a teammate offers, and their agent does that part of the task. A person approves every step.</p>
          <label className="check-row">
            <input type="checkbox" checked={form.help} onChange={(e) => edit({ ...form, help: e.target.checked })} />
            <span>
              Turn on team help for every team
              <span className="setting-hint">While it is off, nobody sees Help in the app or on the web page, and agents have no help tools.</span>
            </span>
          </label>
          <Unsaved when={change.help !== undefined} />
        </section>
      )}
      <section className="settings-card">
        <h3>
          <Icon name="gear" size={15} />
          Lesson limits
        </h3>
        <p className="muted">These slow down a runaway agent. A team starts on the standard value, and its admins can change it up to the maximum. An empty box uses the built-in value.</p>
        {rows(SERVER_LIMITS)}
      </section>
      <section className="settings-card">
        <h3>
          <Icon name="clock" size={15} />
          Activity history
        </h3>
        <p className="muted">How long teams keep their activity feed. Older entries are deleted. Lessons and decisions are always kept. An empty box keeps everything.</p>
        {rows([SERVER_HISTORY])}
        {shorter.length > 0 && (
          <p className="warn" role="alert">
            Teams can lose activity older than {Math.min(...shorter)} days within an hour. This cannot be undone.
          </p>
        )}
      </section>
      <SaveRow disabled={!Object.keys(change).length || saving} result={result} label={shorter.length && sure ? 'Delete older activity: sure?' : 'Save changes'} />
    </form>
  )
}

const LIMIT_FIELDS: { name: LessonLimit; label: string; hint: string }[] = [
  { name: 'lessonsPerMinute', label: 'Lessons a person can add a minute', hint: 'Stops a burst from a loop.' },
  { name: 'lessonsPerDay', label: 'Lessons a person can add a day', hint: 'The most one person adds in a day.' },
  { name: 'suggestionsWaiting', label: 'Suggestions a person can have waiting for review', hint: 'Further ones are refused until some are reviewed.' }
]

/**
 * The server's limits: admins set the lesson ones, only the creator sets how long activity history is kept, because
 * keeping less deletes what is older.
 */
function TeamLimitsSettings({ teamId, owner }: { teamId: string; owner: boolean }) {
  const [now, setNow] = useState<TeamLimits>()
  const [form, setForm] = useState<Record<LessonLimit | 'historyDays', string>>()
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result>()
  // Saving a number that deletes history takes a second press.
  const [sure, setSure] = useState(false)
  const show = (t: TeamLimits) => {
    setNow(t)
    setForm({
      lessonsPerMinute: String(t.limits.lessonsPerMinute),
      lessonsPerDay: String(t.limits.lessonsPerDay),
      suggestionsWaiting: String(t.limits.suggestionsWaiting),
      historyDays: t.historyDays ? String(t.historyDays) : ''
    })
  }
  useEffect(() => {
    window.api.teamLimits(teamId).then(show, (e) => setError(cleanError(e)))
  }, [teamId])
  if (!now || !form) return error ? <div className="error">{error}</div> : null

  // Only what was changed is sent, so a limit nobody touched keeps following the standard one.
  const change: TeamLimitsChange = {}
  for (const { name } of LIMIT_FIELDS) if (form[name] !== String(now.limits[name])) change[name] = form[name] === '' ? null : Number(form[name])
  const days = form.historyDays === '' ? null : Number(form.historyDays)
  if (days !== now.historyDays) change.historyDays = days
  const kept = [now.historyDays, now.hostHistoryDays].filter((d): d is number => !!d)
  // No warning for a number that cannot be saved.
  const allowed = (d: number) => Number.isInteger(d) && d >= now.minHistoryDays && d <= (now.hostHistoryDays ?? 36_500)
  // An emptied box falls back to the server's standard, which can be shorter than what the team keeps now.
  const after = change.historyDays === null ? now.standardHistoryDays : change.historyDays
  const deletes = !!after && allowed(after) && (!kept.length || after < Math.min(...kept))
  const edit = (name: keyof typeof form, value: string) => {
    setResult(undefined)
    setSure(false)
    setForm({ ...form, [name]: value })
  }
  return (
    <form
      className="team-limits settings-card"
      onSubmit={(e) => {
        e.preventDefault()
        setResult(undefined)
        if (deletes && !sure) return setSure(true)
        setSure(false)
        window.api.setTeamLimits(teamId, change).then(
          (t) => {
            show(t)
            setResult({ ok: true, text: 'Saved.' })
          },
          (err) => setResult({ ok: false, text: `Not saved: ${cleanError(err)}` })
        )
      }}
    >
      <h3>
        <Icon name="gear" size={15} />
        Lesson limits and history
      </h3>
      <p className="muted">The limits slow down a runaway agent. Empty a box to go back to the standard value.</p>
      {LIMIT_FIELDS.map(({ name, label, hint }) => (
        <Fragment key={name}>
        <label className="setting">
          <span className="setting-text">
            <span className="setting-label">{label}</span>
            <span className="setting-hint">{hint}</span>
          </span>
          <input className="setting-number" type="number" aria-label={label} min={1} max={now.maximums[name]} value={form[name]} onChange={(e) => edit(name, e.target.value)} />
        </label>
        <Unsaved when={change[name] !== undefined} />
        </Fragment>
      ))}
      <label className="setting">
        <span className="setting-text">
          <span className="setting-label">Days of activity history to keep</span>
          <span className="setting-hint">Older activity is deleted.</span>
        </span>
        <input className="setting-number" type="number" aria-label="Days of activity history to keep" min={now.minHistoryDays} max={now.hostHistoryDays ?? 36_500} placeholder={now.hostHistoryDays ? String(now.hostHistoryDays) : 'All'} value={form.historyDays} disabled={!owner} onChange={(e) => edit('historyDays', e.target.value)} />
      </label>
      <Unsaved when={change.historyDays !== undefined} />
      <p className="muted">
        {now.hostHistoryDays ? `This server keeps at most ${now.hostHistoryDays} days.` : 'Left at All, nothing is deleted.'} Lessons and the decision history are always kept.
        {owner ? '' : ' Only the team’s creator can change the days.'}
      </p>
      {deletes && <p className="warn" role="alert">Activity older than {after} days will be deleted within an hour. This cannot be undone.</p>}
      <SaveRow disabled={!Object.keys(change).length} result={result} label={deletes ? (sure ? 'Delete older activity: sure?' : 'Save and delete older activity') : 'Save changes'} />
    </form>
  )
}
