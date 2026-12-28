import type { Decision } from './types'

/** One row of the team server's work events, as far as the export needs it. */
export interface ExportEvent {
  at: string
  type: string
  repo: string
  user: string
  status?: string
  reason?: string
  tickets?: string[]
  pr?: { number?: number; state?: string }
}

/** A spreadsheet runs a cell that starts like a formula, so such a cell is made plain text. */
const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`

/** What happened in a team, oldest first: work and lesson decisions. A record for an audit, with no totals per person. */
export function activityCsv(events: ExportEvent[], decisions: Decision[]): string {
  const rows = [
    ...events.map((e) => [e.at, e.type, e.user, e.repo, e.tickets?.join(' ') ?? '', [e.status, e.reason, e.pr?.number && `PR ${e.pr.number} ${e.pr.state ?? ''}`.trim()].filter(Boolean).join(', ')]),
    ...decisions.map((d) => [d.at, `lesson.${d.kind}`, d.actor, d.repo, '', d.text])
  ].sort((a, b) => a[0].localeCompare(b[0]))
  return [['when', 'what', 'who', 'repository', 'tickets', 'detail'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}
