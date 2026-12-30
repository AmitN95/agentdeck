// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Session, TeamsView } from '../../shared/types'

vi.hoisted(() => void ((window as unknown as { api: object }).api = { platform: 'darwin' }))
vi.mock('./Queue', () => ({ Queue: () => null }))
import { Dashboard } from './Dashboard'

afterEach(cleanup)

it('lists waiting sessions with their team, and the plans any team is waiting on you for', async () => {
  const none = vi.fn(async () => [])
  const plan = { id: 'p1', name: 'Release week', owner: 'u1', mine: 'none', tasks: [{ assignee: 'me' }] }
  window.api = {
    insights: vi.fn(async () => ({ changes: {}, suggested: 0, touched: {}, lessons: [], overlaps: [] })),
    tools: vi.fn(async () => ({ suggestions: [] })),
    activity: none,
    atomicChats: none,
    reviewAsks: none,
    sharedQueues: vi.fn(async () => [{ teamId: 't2', teamName: 'Globex', me: 'me', people: [], queues: [plan] }])
  } as unknown as typeof window.api
  const onPlan = vi.fn()
  const session = { id: 'a', title: 'Fix rounding', repoKey: 'x/pay', agent: 'claude', status: 'waiting', teamId: 't1', createdAt: 1 } as Session
  const teams = { teams: [{ id: 't1', name: 'Acme' }, { id: 't2', name: 'Globex' }] } as unknown as TeamsView
  render(<Dashboard sessions={[session]} teammates={[]} teams={teams} onOpen={() => {}} onPlan={onPlan} />)
  fireEvent.click(await screen.findByText('Release week'))
  expect(onPlan).toHaveBeenCalledWith('t2/p1')
  expect(screen.getAllByText(/· Claude Code · Acme/).length).toBeGreaterThan(0)
})

it('counts people, not their sessions, and says stopped where a session stopped', async () => {
  window.api = { insights: vi.fn().mockRejectedValue(new Error('x')), tools: vi.fn().mockRejectedValue(new Error('x')), activity: vi.fn(async () => []), atomicChats: vi.fn(async () => []), reviewAsks: vi.fn(async () => []) } as unknown as typeof window.api
  const s = (id: string, more: object) => ({ id, title: id, repoKey: 'x/pay', agent: 'claude', createdAt: 1, ...more }) as Session
  const mate = (id: string, user: string) => ({ id, user, repo: 'x/pay', title: id, status: 'running', machine: 'm', teamId: 't1' }) as never
  render(<Dashboard sessions={[s('a', { status: 'exited', exitCode: 0 }), s('b', { status: 'exited', exitCode: 1 }), s('c', { status: 'waiting', attention: 'done' })]} teammates={[mate('1', 'Dana'), mate('2', 'Dana'), mate('3', 'Omer')]} teams={null} onOpen={() => {}} />)
  expect(await screen.findByText('2 done · 1 stopped')).toBeTruthy()
  expect(screen.getByText('Teammates live').parentElement!.textContent).toBe('2Teammates live3 sessions')
  expect(screen.getByText(/You · Done/)).toBeTruthy()
})
