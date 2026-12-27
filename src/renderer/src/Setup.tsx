import { useEffect, useState } from 'react'
import type { EnvironmentCheck } from '../../shared/types'

const AGENT_CHECKS = ['claude', 'codex', 'gemini']

/** On the first screen: what is missing on this computer and the command that fixes it. */
export function SetupCheck() {
  const [checks, setChecks] = useState<EnvironmentCheck[] | null>(null)
  const [copied, setCopied] = useState('')
  const load = () => (setChecks(null), setCopied(''), void window.api.environment().then(setChecks))
  useEffect(load, [])
  if (!checks) return <p className="muted">Checking your tools…</p>
  const agents = checks.filter((c) => AGENT_CHECKS.includes(c.id))
  return (
    <div className="setup-check">
      <p className="muted">
        {agents.length && !agents.some((c) => c.ok)
          ? 'Install and sign in to one agent to start your first session.'
          : 'You need git and one agent. The rest is optional.'}
      </p>
      <ul>
        {checks.map((c) => (
          <li key={c.id} className={c.ok ? 'ok' : c.required ? 'bad' : 'missing'}>
            <span aria-hidden="true">{c.ok ? '✓' : c.required ? '✕' : '○'}</span>
            <span>{c.label}{!c.ok && AGENT_CHECKS.includes(c.id) && <span className="muted"> · optional</span>}<span className="sr-only">{c.ok ? ': ready' : ': not ready'}</span></span>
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
        ))}
      </ul>
      <button onClick={load}>Check again</button>
    </div>
  )
}
