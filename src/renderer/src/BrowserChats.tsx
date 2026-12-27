import { useState } from 'react'
import type { WebSetup } from '../../shared/types'
import { unreachable } from '../../shared/browserreach'
import { cleanError } from './errors'
import { Copy } from './Copy'

const WHY = {
  private: 'This address works only on your own network, so Claude on the web cannot reach it.',
  http: 'This address is not HTTPS, so Claude on the web cannot use it safely, and claude.ai may refuse it.',
  port: 'claude.ai connects to port 443 only, so it cannot use this address.'
}

/** Claude in a browser: claude.ai chats over a custom connector, Claude Code on the web over files in the project. */
export function BrowserChats({ url, token }: { url: string; token: string }) {
  const [done, setDone] = useState<WebSetup | null>(null)
  const [error, setError] = useState('')
  const why = unreachable(url)
  const env = `AGENTDECK_URL=${url.replace(/\/mcp$/, '')}\nAGENTDECK_TOKEN=${token}`
  const add = () => (setError(''), void window.api.webAgentSetup().then((r) => r && setDone(r), (e) => setError(cleanError(e))))
  return (
    <>
      <h3>Claude in the browser</h3>
      <p className="muted">
        Both connect from Anthropic's servers, so this team server must be on a public HTTPS address. AgentDeck does not make it public.
      </p>
      {why && <p className="error">{WHY[why]}</p>}

      <details>
        <summary>Claude Code on the web</summary>
        <ol>
          <li>
            Add the setup files to your project, then commit and push them. They hold no address and no token.
            <div><button type="button" className="fit" onClick={add}>Add to a project…</button></div>
            {done && <p className="muted" role="status">Added {done.files.join(', ')} to {done.folder}.</p>}
            {done && done.ignored.length > 0 && (
              <p className="error">Git ignores {done.ignored.join(', ')}, so a web session will not get them. Remove the ignore rule or use git add -f.</p>
            )}
            {error && <div className="error" role="alert">{error}</div>}
          </li>
          <li>
            In the cloud environment on claude.ai/code, add these environment variables. Anyone who uses that environment can read them.
            <Copy text={env} />
          </li>
          <li>Under Network access, choose Limited and add your server's host to Allowed domains.</li>
        </ol>
        <p className="muted">The session then shows in the team with its state. It sends the repository, branch, model and ticket, never your prompts or code.</p>
      </details>

      <details>
        <summary>Claude chat (claude.ai)</summary>
        <ol>
          <li>
            In claude.ai, add a custom connector with this address.
            <Copy text={url} />
          </li>
          <li>
            Choose API key, send as <b>Authorization: Bearer</b>, and paste this token.
            <Copy text={token} />
          </li>
          <li>In a chat, turn the connector on and say which repository you mean.</li>
        </ol>
        <p className="muted">
          Claude reads and suggests lessons, and lists the chat in the team only when it decides or you ask. AgentDeck never sees the conversation.
        </p>
      </details>
    </>
  )
}
