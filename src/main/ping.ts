import { sessionState, type Session } from '../shared/types'

/**
 * A short message to your own phone, through a webhook you give: an ntfy topic, a Slack incoming webhook, or anything
 * that takes a POST. It names the project and what happened, never a title, a branch or anything an agent wrote.
 */
export const pingUrl = (url: string): boolean => {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

export function pingText(s: Pick<Session, 'repoKey' | 'status' | 'attention' | 'resolved' | 'exitCode' | 'idle'>): string | null {
  const what = { 'needs-you': 'needs you', done: 'finished', stopped: 'stopped', ready: null, working: null, resolved: null }[sessionState(s)]
  return what ? `AgentDeck: a session in ${s.repoKey.split('/').pop()} ${what}.` : null
}

/** Sends one message. Returns what went wrong, or '' when the other side took it. */
export async function sendPing(url: string, text: string, post: typeof fetch = fetch): Promise<string> {
  if (!pingUrl(url)) return 'The address has to start with https://.'
  const slack = new URL(url).hostname === 'hooks.slack.com'
  try {
    const res = await post(url, {
      method: 'POST',
      headers: { 'content-type': slack ? 'application/json' : 'text/plain; charset=utf-8' },
      body: slack ? JSON.stringify({ text }) : text,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
    return res.ok ? '' : `The address answered ${res.status}.`
  } catch {
    return 'The address could not be reached.'
  }
}
