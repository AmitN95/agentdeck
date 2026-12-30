import { useEffect, useState } from 'react'
import type { EnvironmentCheck } from '../../shared/types'
import { cleanError } from './errors'

const AGENT_CHECKS = ['claude', 'codex', 'gemini']

/** On the first screen: what is missing on this computer and the command that fixes it. */
export function SetupCheck() {
  const [checks, setChecks] = useState<EnvironmentCheck[] | null>(null)
  const [copied, setCopied] = useState('')
  const [error, setError] = useState('')
  const load = () => (setChecks(null), setCopied(''), setError(''), void window.api.environment().then(setChecks, (e) => setError(cleanError(e))))
  useEffect(load, [])
  if (error)
    return (
      <div className="setup-check">
        <p className="error" role="alert">Your tools could not be checked: {error}</p>
        <button onClick={load}>Check again</button>
      </div>
    )
  if (!checks) return <p className="muted">Checking your tools…</p>
  const agents = checks.filter((c) => AGENT_CHECKS.includes(c.id))
  const agentReady = agents.some((c) => c.ok)
  const git = checks.find((c) => c.id === 'git')
  const ready = agentReady && !!git?.ok
  // Only what stands between you and a first session is shown; everything else waits behind one click.
  const blocking = checks.filter((c) => (c.required && !c.ok) || (!agentReady && AGENT_CHECKS.includes(c.id)))
  const rest = checks.filter((c) => !blocking.includes(c) && !c.ok)
  const row = (c: EnvironmentCheck) => (
    <li key={c.id} className={c.ok ? 'ok' : c.required ? 'bad' : 'missing'}>
      <span aria-hidden="true">{c.ok ? '✓' : c.required ? '✕' : '○'}</span>
      <span>{c.label}<span className="sr-only">{c.ok ? ': ready' : ': not ready'}</span></span>
      {c.fix && (
        <span className="setup-fix">
          <code title="Select to copy">{c.fix}</code>
          {c.command && (
            <button type="button" className="ghost" aria-label={`Copy the command for ${c.label}`} onClick={() => void window.api.copy(c.fix!).then(() => setCopied(c.id))}>
              {copied === c.id ? 'Copied' : 'Copy'}
            </button>
          )}
        </span>
      )}
    </li>
  )
  return (
    <div className="setup-check">
      <p className={ready ? 'setup-ready' : 'muted'} role="status">
        {ready
          ? `✓ Ready: ${checks.filter((c) => c.ok && c.id !== 'gh').map((c) => c.label).join(', ')}`
          : !agentReady
            ? 'Install and sign in to one agent to start your first session.'
            : 'Install git to start your first session.'}
      </p>
      {blocking.length > 0 && <ul>{blocking.map(row)}</ul>}
      {rest.length > 0 && (
        <details>
          <summary>Optional tools ({rest.length})</summary>
          <ul>{rest.map(row)}</ul>
        </details>
      )}
      <button onClick={load}>Check again</button>
    </div>
  )
}
