/** Someone asked you to review a pull request. */
export interface ReviewAsk {
  id: string
  from: string
  repo: string
  pr: string
  title: string
  createdAt: string
  /** Which of your teams it came through. */
  teamId: string
  teamName: string
}

export interface Teammate {
  id: string
  name: string
}

const PR = /^https:\/\/([a-z0-9.-]+)(?::\d{1,5})?\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:pull|(?:-\/)?merge_requests)\/\d{1,10}\/?$/i

/**
 * The repository (host/owner/name) a pull or merge request address is in, or null when it is not one (a compare page,
 * which AgentDeck opens when it has no GitHub CLI, is not). The team server has the same rule (server/asks.mjs).
 */
export function pullRequestRepo(url: string | undefined): string | null {
  const found = url && url.length <= 500 ? PR.exec(url) : null
  if (!found || found[2].split('/').some((p) => p === '.' || p === '..')) return null
  return `${found[1]}/${found[2]}`.toLowerCase()
}
