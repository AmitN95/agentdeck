import { expect, it } from 'vitest'
import { activityCsv } from './activity-csv'
import type { Decision } from './types'

it('writes work and lesson decisions in time order, with formulas made plain text', () => {
  const csv = activityCsv(
    [{ at: '2026-01-02T00:00:00Z', type: 'pr.updated', user: 'Dana', repo: 'r', tickets: ['ENG-1'], status: 'waiting', pr: { number: 4, state: 'merged' } }],
    [{ at: '2026-01-01T00:00:00Z', kind: 'approved', actor: '=cmd()', repo: 'r', text: 'Say "no"' } as Decision]
  )
  expect(csv.split('\r\n')).toEqual([
    '"when","what","who","repository","tickets","detail"',
    '"2026-01-01T00:00:00Z","lesson.approved","\'=cmd()","r","","Say ""no"""',
    '"2026-01-02T00:00:00Z","pr.updated","Dana","r","ENG-1","waiting, PR 4 merged"',
    ''
  ])
})
