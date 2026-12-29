// Team help as the app shows it: the shapes of GET /v1/help, and where a request belongs on the screen (the same rule
// as the team's web page, server/web/board.js).

export interface HelpRequest {
  id: string
  repo: string
  tags: string[]
  expiresAt: string
}

export interface HelpOffer {
  member_id: string
  name: string
  state: 'offered' | 'chosen' | 'approved' | 'sent' | 'declined' | 'unavailable'
  confidence?: 'high' | 'medium' | 'low'
  report?: string
}

/** A request your agent made. */
export interface HelpAsked extends HelpRequest {
  need: string
  hash: string
  state: 'waiting' | 'open' | 'closed'
  nobody: boolean
  offers: HelpOffer[]
}

/** A request a teammate made that you can answer. */
export interface HelpIncoming extends HelpRequest {
  from: string
  state: 'open' | 'offered' | 'chosen' | 'approved' | 'drafted' | 'sent'
  confidence?: 'high' | 'medium' | 'low'
  need?: string
  hash?: string
  report?: string
  reportHash?: string
}

export interface HelpSettings {
  capabilities: string[]
  /** null: everyone in the team, including people who join later. */
  askers: string[] | null
  reads: boolean
  prompts: boolean
}

export interface HelpData {
  asked: HelpAsked[]
  toHelp: HelpIncoming[]
  reported: { tag: string; state: 'new' | 'offered' | 'never'; live: boolean }[]
  settings: HelpSettings
  teammates: { id: string; name: string }[]
  /** Whether this computer was allowed to approve, from the web page. */
  canApprove: boolean
  apps: { id: string; name: string; createdAt: string }[]
  notify: { until: string } | null
}

export interface HelpTeam {
  id: string
  name: string
  /** The server's web address, for the notifier's install command. */
  server?: string
  data?: HelpData
  error?: string
}

export const HELP_ACTIONS = ['open', 'approve', 'cancel', 'offer', 'choose', 'skill', 'settings', 'notify', 'notify/off', 'app/remove'] as const
export type HelpAction = (typeof HELP_ACTIONS)[number]

export type HelpGroup = 'Needs you' | 'In progress' | 'Done'

/** Offers came in and nobody is chosen yet. */
export const pickable = (r: HelpAsked): boolean => r.state === 'open' && r.offers.some((o) => o.state === 'offered') && r.offers.every((o) => o.state === 'offered' || o.state === 'declined' || o.state === 'unavailable')

export const askedGroup = (r: HelpAsked): HelpGroup => (r.state === 'waiting' || pickable(r) ? 'Needs you' : r.state === 'closed' || r.offers.some((o) => o.state === 'sent') ? 'Done' : 'In progress')

export const incomingGroup = (r: HelpIncoming): HelpGroup => (r.state === 'open' || r.state === 'chosen' || r.state === 'approved' || r.state === 'drafted' ? 'Needs you' : r.state === 'sent' ? 'Done' : 'In progress')

export const needsYou = (data: HelpData): number => data.asked.filter((r) => askedGroup(r) === 'Needs you').length + data.toHelp.filter((r) => incomingGroup(r) === 'Needs you').length
