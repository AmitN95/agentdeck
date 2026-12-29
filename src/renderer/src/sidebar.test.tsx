// @vitest-environment jsdom
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppCommand } from '../../shared/types'
import { stubApi } from './test/dom'

vi.mock('./terminals', () => ({ disposeTerminal: vi.fn(), getTerminal: vi.fn(), setTerminalTheme: vi.fn() }))
// The main area of each view is not what is tested here.
vi.mock('./Tools', () => ({ ToolsPanel: () => null }))
vi.mock('./Dashboard', () => ({ Dashboard: () => null }))

// Modules read window.api.platform as they load, so the app is imported after the preload is in place.
vi.hoisted(() => void ((window as unknown as { api: unknown }).api = { platform: 'darwin' }))
const { App } = await import('./App')

describe('the sidebar', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
    const off = () => () => {}
    stubApi({
      settings: vi.fn(async () => ({ settings: {} })),
      listSessions: vi.fn(async () => []),
      teams: vi.fn(async () => ({ teams: [] })),
      teamPresence: vi.fn(async () => []),
      queue: vi.fn(async () => ({ tasks: [], paused: false, spentTokens: 0 })),
      overviewWindowOpen: vi.fn(async () => false),
      onSettings: off,
      onSessions: off,
      onCommand: off,
      onOverviewWindow: off,
      onNotices: off,
      notices: vi.fn(async () => []),
      // Returned from an effect, so it must not be a promise.
      sessionShown: () => {}
    })
  })

  it('keeps the task queue on every view', async () => {
    const { container } = render(<App />)
    const side = within(container.querySelector<HTMLElement>('.sidebar')!)
    const queue = () => side.queryByRole('button', { name: /Task queue/ })
    expect(queue()).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Tools' }))
    expect(queue()).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /^Overview/ }))
    expect(queue()).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Sessions' }))
    expect(queue()).toBeTruthy()
  })

  it('opens Settings on Updates when an update notice asks for it', async () => {
    let send: (c: AppCommand) => void = () => {}
    window.api.onCommand = (cb) => ((send = cb), () => {})
    window.api.updateStatus = vi.fn(async () => ({ state: 'idle' as const, mode: 'auto' as const, current: '1.0.0' }))
    window.api.onUpdate = () => () => {}
    render(<App />)
    act(() => send({ type: 'settings', tab: 'updates' }))
    expect(await screen.findByRole('tab', { name: 'Updates', selected: true })).toBeTruthy()
  })

  it('stays on the view you are on while you open the queue', async () => {
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: 'Tools' }))
    await userEvent.click(screen.getByRole('button', { name: /Task queue/ }))
    expect(screen.getByRole('dialog', { name: 'Queued tasks' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tools' }).getAttribute('aria-current')).toBe('page')
  })
})
