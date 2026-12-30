import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { WebSetup } from '../../shared/types'
import { unreachable, type Unreachable } from '../../shared/browserreach'
import { cleanError } from './errors'
import { Copy } from './Copy'
import { Icon } from './Icon'

const GUIDE = 'https://github.com/AmitNakash95/agentdeck/blob/main/docs/browser.md'
const CONNECTOR_GUIDE = 'https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp'

const WHY: Record<Unreachable, string> = {
  private: 'Not available yet: this server’s address works only on your own network.',
  http: 'Not available yet: this server’s address is not HTTPS.',
  port: 'Not available yet: claude.ai connects to port 443 only, and this server uses another port.'
}

const PLACES = [
  ['web', 'Claude Code on the web'],
  ['chat', 'claude.ai chat'],
  ['terminal', 'Terminal or CI']
] as const
type Place = (typeof PLACES)[number][0]

/** A link that opens in the person's own browser. */
const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children} ↗
  </a>
)

/** Why the browser cannot use this address, and where to read what to do. */
const Blocked = ({ why }: { why: Unreachable | null }) =>
  why && (
    <p className="error">
      <span>
        {WHY[why]} Anthropic connects from its own servers, so it needs a public HTTPS address. <Out href={GUIDE}>What to do</Out>
      </span>
    </p>
  )

/** The setup Claude Code on the web needs: files in the project, then two settings of its cloud environment. */
function Web({ url, token }: { url: string; token: string }) {
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<WebSetup | null>(null)
  const [error, setError] = useState('')
  const why = unreachable(url)
  const server = url.replace(/\/mcp$/, '')
  const add = () => {
    setBusy(true)
    setError('')
    void window.api
      .webAgentSetup()
      .then((r) => r && setDone(r), (e) => setError(cleanError(e)))
      .finally(() => setBusy(false))
  }
  return (
    <>
      {/* claude.ai's port rule does not apply to a cloud session. */}
      <Blocked why={why === 'port' ? null : why} />
      <ol className="steps connect-steps">
        <li>
          <b>Add the setup to your project</b>
          <span className="muted">Three files, with no address or token in them.</span>
          <button type="button" className="fit" onClick={add} disabled={busy}>
            {busy ? 'Adding…' : done ? 'Add to another project…' : 'Choose a project…'}
          </button>
          {done && (
            <span role="status">
              <Icon name="check" size={13} /> Added to <b>{done.folder}</b>. Now commit and push: <code>{done.files.join(' ')}</code>
            </span>
          )}
          {done && done.ignored.length > 0 && (
            <span className="warn">Git ignores {done.ignored.join(', ')}, so a web session will not get them. Remove the ignore rule, or use git add -f.</span>
          )}
          {error && (
            <span className="error" role="alert">
              {error}
            </span>
          )}
        </li>
        <li>
          <b>Add these variables to your cloud environment</b>
          <span className="muted">
            On <Out href="https://claude.ai/code">claude.ai/code</Out>. Anyone who uses that environment can read them.
          </span>
          <Copy text={`AGENTDECK_URL=${server}\nAGENTDECK_TOKEN=${token}`} />
        </li>
        <li>
          <b>Let it reach your server</b>
          <span className="muted">In the same environment: Network access → Limited → Allowed domains.</span>
          <Copy text={hostOf(server)} />
        </li>
      </ol>
      <p className="muted">
        Sessions then show in your team with their state, and use its lessons. Sent: repository, branch, model, state and ticket. Never
        your prompts or code.
      </p>
    </>
  )
}

const hostOf = (address: string): string => {
  try {
    return new URL(address).hostname
  } catch {
    return address
  }
}

function Chat({ url, token }: { url: string; token: string }) {
  return (
    <>
      <Blocked why={unreachable(url)} />
      <ol className="steps connect-steps">
        <li>
          <b>Add a custom connector in claude.ai</b>
          <span className="muted">
            Use this address. <Out href={CONNECTOR_GUIDE}>Anthropic’s guide</Out>
          </span>
          <Copy text={url} />
        </li>
        <li>
          <b>Sign it in with this token</b>
          <span className="muted">Choose API key, sent as Authorization: Bearer.</span>
          <Copy text={token} />
        </li>
        <li>
          <b>Try it in a chat</b>
          <span className="muted">Turn the connector on, then ask, with your repository:</span>
          <Copy text="Using AgentDeck, what lessons has my team saved for github.com/owner/repo? List this chat on the team." />
        </li>
      </ol>
      <p className="muted">
        A chat can read and suggest lessons. It shows in your team only when Claude lists it. AgentDeck never sees the conversation.
      </p>
    </>
  )
}

export function ConnectAgent({ teamId }: { teamId: string }) {
  const [ep, setEp] = useState<{ url: string; token: string } | null>(null)
  const [shown, setShown] = useState<{ token: string; own: boolean } | null>(null)
  const [place, setPlace] = useState<Place>('web')
  const [error, setError] = useState('')
  const open = useRef<HTMLDivElement>(null)
  useEffect(() => void window.api.mcpEndpoint(teamId).then(setEp, (e) => setError(cleanError(e))), [teamId])
  // It opens at the bottom of a long dialog.
  useEffect(() => void (shown && open.current?.scrollIntoView?.({ block: 'nearest' })), [shown])
  const [busy, setBusy] = useState(false)
  if (!ep) return error ? <div className="error" role="alert">{error}</div> : null
  // An older server makes no agent tokens: the command then carries your own, and says so.
  const show = () => {
    if (busy) return
    setBusy(true)
    setError('')
    void window.api.agentToken(teamId).then(
      (t) => {
        // An address no browser can reach starts on what does work.
        if (!t && !ep.token) return setError('This team server could not make a token for an agent. Update it and try again.')
        setPlace(t && !unreachable(ep.url) ? 'web' : 'terminal')
        setShown({ token: t ?? ep.token, own: !t })
      },
      (e) => setError(cleanError(e))
    ).finally(() => setBusy(false))
  }
  const claude = `claude mcp add --transport http agentdeck ${ep.url} --header "Authorization: Bearer ${shown?.token}"`
  const json = JSON.stringify({ mcpServers: { agentdeck: { type: 'http', url: ep.url, headers: { Authorization: `Bearer ${shown?.token}` } } } })
  const terminal = (
    <>
      <label>Claude Code</label>
      <Copy text={claude} />
      <label>Other MCP clients (JSON config)</label>
      <Copy text={json} />
    </>
  )
  return (
    <>
      <h3>
        <Icon name="link" size={15} />
        Connect agents outside AgentDeck
      </h3>
      <p className="muted">
        Claude on the web, a CI job or another machine can use your team’s lessons and show what it works on. It gets a token of its own:
        it shows under your name, can only suggest lessons, and has none of your rights. The token runs out after 30 days unless your server says otherwise; make a new one then.
      </p>
      {shown ? (
        <div ref={open}>
          {shown.own ? (
            // Your own token is never offered to a cloud environment or claude.ai.
            <>
              <p className="error">This team server is older than the app, so the command contains your own token. Update the server first.</p>
              {terminal}
            </>
          ) : (
            <>
              <div className="tabs connect-tabs" role="group" aria-label="Where the agent runs">
                {PLACES.map(([id, name]) => (
                  <button key={id} type="button" className={place === id ? 'on' : ''} aria-pressed={place === id} onClick={() => setPlace(id)}>
                    {name}
                  </button>
                ))}
              </div>
              {/* All stay mounted, so what was added to a project is still said after looking elsewhere. */}
              <div hidden={place !== 'web'}>
                <Web url={ep.url} token={shown.token} />
              </div>
              <div hidden={place !== 'chat'}>
                <Chat url={ep.url} token={shown.token} />
              </div>
              <div hidden={place !== 'terminal'}>{terminal}</div>
            </>
          )}
        </div>
      ) : (
        <button type="button" className="fit" disabled={busy} onClick={show}>
          Show how to connect
        </button>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </>
  )
}
