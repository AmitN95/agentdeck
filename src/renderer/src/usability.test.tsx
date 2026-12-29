// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { ProjectPicker } from './ProjectPicker'
import { Queue } from './Queue'
import { SetupCheck } from './Setup'
import { stubApi } from './test/dom'

it('leads with choosing a folder when there are no projects to pick from', async () => {
  const api = stubApi({ pickRepo: vi.fn(() => Promise.resolve('/work/shop')) })
  const onChange = vi.fn()
  render(<ProjectPicker id="p" value="" projects={[]} onChange={onChange} onProjects={vi.fn()} />)
  expect(screen.queryByRole('combobox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Choose a folder…' }))
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith('/work/shop'))
  expect(api.pickRepo).toHaveBeenCalled()
})

const check = (id: string, ok: boolean, required = false) => ({ id, label: id, ok, required })

it('shows only what blocks a first session, and folds the optional tools away', async () => {
  stubApi({ environment: vi.fn(() => Promise.resolve([check('git', true, true), check('claude', false), check('gemini', false), check('gh', false)])) })
  render(<SetupCheck />)
  expect(await screen.findByText('Install and sign in to one agent to start your first session.')).toBeTruthy()
  expect(screen.getByText('claude').closest('details')).toBeNull()
  expect(screen.getByText('gh').closest('details')).toBeTruthy()
  expect(screen.getByText('Optional tools (1)')).toBeTruthy()
})

it('says in one line when you are ready', async () => {
  stubApi({ environment: vi.fn(() => Promise.resolve([check('git', true, true), check('claude', true), check('codex', false), check('gh', true)])) })
  render(<SetupCheck />)
  expect(await screen.findByText('✓ Ready: git, claude')).toBeTruthy()
  expect(screen.getByText('codex').closest('details')).toBeTruthy()
})

it('shows a queued task that is waiting for you as needing you, not as running', async () => {
  const task = { id: 'a', title: 'Task a', prompt: 'a', status: 'running', sessionId: 's1', repo: '/r' }
  stubApi({ settings: vi.fn(() => Promise.resolve({ settings: {} })), queue: vi.fn(() => Promise.resolve({ tasks: [task], paused: false, spentTokens: 0 })) })
  const session = { id: 's1', title: 'Task a', status: 'waiting', attention: 'input' }
  render(<Queue compact sessions={[session as never]} onOpen={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /Task queue/ }))
  expect(await screen.findByRole('img', { name: 'Needs you' })).toBeTruthy()
})

it('keeps a running task running when its session has only finished a turn', async () => {
  const task = { id: 'a', title: 'Task a', prompt: 'a', status: 'running', sessionId: 's1', repo: '/r' }
  stubApi({ settings: vi.fn(() => Promise.resolve({ settings: {} })), queue: vi.fn(() => Promise.resolve({ tasks: [task], paused: false, spentTokens: 0 })) })
  render(<Queue compact sessions={[{ id: 's1', title: 'Task a', status: 'waiting', attention: 'done' } as never]} onOpen={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /Task queue/ }))
  expect(await screen.findByRole('img', { name: 'running' })).toBeTruthy()
})

it('never wraps the queue bar onto a second line', () => {
  expect(css).not.toContain('.queue-bar { display: flex; flex-wrap: wrap;')
})

// jsdom does no layout: these two are checked on the stylesheet itself.
const css = readFileSync(join(import.meta.dirname, 'styles.css'), 'utf8')

it('keeps the session title on the first line of its row and the state on the second', () => {
  expect(css).toContain('.session > * { grid-row: 1; }')
  expect(css).toContain('.session > .session-sub { grid-row: 2;')
})

it('keeps a dialog’s buttons in view while the dialog scrolls', () => {
  expect(css).toMatch(/\.modal > form > \.row\.end:last-child \{ position: sticky;/)
})

it('gives a short window’s height to the session list', () => {
  expect(css).toMatch(/@media \(max-height: 640px\) \{[^@]*\.sidebar \.github-profile \{ display: none; \}/)
})

it('keeps scrolled text from showing through a dialog’s pinned buttons', () => {
  const footer = css.split('\n').find((line) => line.startsWith('.modal > .row.end:last-child'))
  expect(footer).toMatch(/background: [^;]*, var\(--panel\);/)
})

it('keeps the keyboard focus ring over a button’s own shadow', () => {
  expect(css).toMatch(/button:focus-visible,[^{]*\[role='tab'\]:focus-visible \{ box-shadow: var\(--focus\) !important; \}/)
})

it('drops the view names, not the icons, where the sidebar is too narrow for both', () => {
  expect(css).toMatch(/\.view-switch \{ container-type: inline-size; \}/)
  expect(css).toMatch(/@container \(max-width: 232px\) \{[^@]*\.view-switch \.view-name \{ position: absolute;[^@]*\.view-switch button > \.icon \{ display: inline-block; \}/)
})
