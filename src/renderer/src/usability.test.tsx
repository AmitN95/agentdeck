// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Icon } from './Icon'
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

describe('small text is readable (4.5:1) on every surface it sits on', () => {
  type C = number[]
  const hex = (s: string): C => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255)
  const mix = (a: C, b: C, p: number) => a.map((v, i) => v * p + b[i] * (1 - p))
  const lum = (c: C) => c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0)
  const ratio = (a: C, b: C) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
  const theme = (start: string) => {
    const block = css.slice(css.indexOf(start), css.indexOf('color-scheme:', css.indexOf(start)))
    return (name: string) => new RegExp(`${name}: ([^;]+);`).exec(block)?.[1] ?? ''
  }
  const text = (v: (n: string) => string) => {
    const [, share, toward] = /accent\) (\d+)%, (#\w{6})\)/.exec(v('--accent-text'))!
    return { muted: hex(v('--muted')), amber: hex(v('--amber')), waiting: hex(v('--t-amber')), accent: mix(hex(v('--accent')), hex(toward), Number(share) / 100) }
  }
  it.each([[':root[data-theme=\'light\'] {', hex('#f6f8fd'), hex('#d7e8fb')], [':root {', hex('#151a26'), hex('#1b2233')]])('%s', (start, plain, glass) => {
    const v = theme(start)
    const chosen = mix(hex(v('--accent')), glass, 0.24)
    for (const [name, c] of Object.entries(text(v))) for (const at of [plain, glass, chosen]) expect(ratio(c, at), name).toBeGreaterThanOrEqual(4.5)
  })
})

it('keeps what is cut off, covered or see-through from coming back', () => {
  const rule = (start: string) => css.split('\n').find((l) => l.trimStart().startsWith(start)) ?? ''
  // The number of sessions stays next to a long project name.
  expect(rule('.count {')).toContain('flex: none')
  expect(rule('.project-head {')).toContain('width: 100%')
  expect(rule('.profile-foot {')).toMatch(/background: [^;]*, var\(--panel\);/)
  expect(css).toMatch(/@media \(max-height: 640px\) \{[^@]*\.view-switch \.tab-badge \{ position: static;/)
  expect(css).toMatch(/\.app\.with-panel \.split, [^{]*\{ padding-inline-end: 368px; \}/)
  expect(rule('.savers .row-main .muted {')).toContain('white-space: normal')
  expect(rule('.session.active {')).toContain('box-shadow: inset 0 0 0 1px')
  expect(rule('summary {')).toContain('list-style: none')
  expect(css).toMatch(/\.modal > :nth-last-child\(2\):has\(\+ \.row\.end\)[^{]*\{ margin-bottom: 14px; \}/)
  expect(rule(":root[data-theme='light'] .modal {")).toContain('var(--panel)')
  expect(rule('.modal .review-by {')).toContain('nowrap')
})

it('draws the three dots of More filled', () => {
  const { container } = render(<Icon name="more" />)
  expect(container.querySelectorAll('circle[fill="currentColor"]')).toHaveLength(3)
})
