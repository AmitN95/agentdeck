import { expect, it } from 'vitest'
import { awaySummary } from './away'

const s = (id: string, status: 'running' | 'waiting' | 'exited', statusSince: number, more: object = {}) => ({ id, status, statusSince, ...more })

it('lists everything still waiting, and only what finished or failed since you left', () => {
  const list = [
    s('asked-before', 'waiting', 5),
    s('done-new', 'waiting', 20, { attention: 'done' as const }),
    s('done-old', 'exited', 5, { exitCode: 0 }),
    s('failed-new', 'exited', 20, { exitCode: 1 }),
    s('stopped-by-you', 'exited', 20),
    s('busy', 'running', 20),
    s('closed', 'exited', 20, { exitCode: 1, resolved: true })
  ]
  const a = awaySummary(list, 10)
  expect([a.waiting, a.finished, a.failed].map((l) => l.map((x) => x.id))).toEqual([['asked-before'], ['done-new'], ['failed-new']])
})
