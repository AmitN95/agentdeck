// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { stubApi } from './test/dom'

vi.mock('./terminals', () => ({ disposeTerminal: vi.fn(), getTerminal: () => ({ el: document.createElement('div'), fit: { fit: () => {} }, term: { focus: () => {}, onData: () => {} } }), setTerminalTheme: vi.fn() }))

// Modules read window.api.platform as they load, so the app is imported after the preload is in place.
vi.hoisted(() => void ((window as unknown as { api: unknown }).api = { platform: 'darwin' }))
const { App } = await import('./App')

it('says in words what each session is doing, and how many need you', async () => {
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  const off = () => () => {}
  const session = { id: 's1', title: 'Fix rounding', agent: 'codex', status: 'waiting', attention: 'input', repo: '/r', repoKey: 'r', branch: 'b', baseBranch: 'main', worktree: '/w', createdAt: 0 }
  stubApi({
    settings: vi.fn(async () => ({ settings: {} })),
    listSessions: vi.fn(async () => [session]),
    teams: vi.fn(async () => ({ teams: [{ id: 'personal', name: 'Personal', ok: true, pending: 0 }] })),
    teamPresence: vi.fn(async () => [{ id: 'm1', user: 'Omer', machine: 'omer-laptop', title: 'Retry webhooks', repo: 'r', agent: 'claude', status: 'running', teamId: 'personal' }, { id: 'm2', user: 'Dana', machine: 'Claude Code on the web', title: 'Claude Code session', repo: 'r', agent: 'claude', status: 'waiting', teamId: 'personal' }]),
    queue: vi.fn(async () => ({ tasks: [], paused: false, spentTokens: 0 })),
    overviewWindowOpen: vi.fn(async () => false),
    notices: vi.fn(async () => []),
    onSettings: off,
    onSessions: off,
    onCommand: off,
    onOverviewWindow: off,
    onNotices: off,
    sessionShown: () => {}
  })
  const { container } = render(<App />)
  expect(await screen.findByText('1 needs you')).toBeTruthy()
  expect(container.querySelector('.session .session-sub')?.textContent).toBe('Needs you · Codex')
  expect(screen.getByText('Add a team')).toBeTruthy()
  await vi.waitFor(() => expect(container.querySelector('.session.teammate .session-sub')?.textContent).toBe('Working · Omer'))
  // Only the cloud session is marked: a teammate's own computer is the usual case.
  expect([...container.querySelectorAll('.session.teammate')].map((row) => row.querySelector('.remote-tag')?.textContent)).toEqual([undefined, 'web'])
})
