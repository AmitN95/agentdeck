// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Learning, Session } from '../../shared/types'
import { GivenLessons } from './GivenLessons'

afterEach(cleanup)

const session = { id: 'a', agent: 'claude', createdAt: Date.parse('2026-02-01') } as Session
const lesson = (id: string, createdAt: string, text: string) => ({ id, createdAt, text, author: 'Dana' }) as Learning

it('counts the lessons a session is given and lists them, newest first', async () => {
  window.api = { learnings: vi.fn(async () => [lesson('1', '2026-01-01', 'Run migrations first'), lesson('2', '2026-03-01', 'Use the fake clock')]) } as unknown as typeof window.api
  render(<GivenLessons session={session} />)
  fireEvent.click(await screen.findByText('2 lessons'))
  const items = screen.getAllByRole('listitem').filter((e) => e.tagName === 'LI')
  expect(items.map((e) => e.textContent)).toEqual(['Use the fake clockDana · added after this session started', 'Run migrations firstDana'])
})

it('shows nothing without lessons', async () => {
  const learnings = vi.fn(async () => [])
  window.api = { learnings } as unknown as typeof window.api
  const { container } = render(<GivenLessons session={session} />)
  await vi.waitFor(() => expect(learnings).toHaveBeenCalled())
  expect(container.textContent).toBe('')
})

it('closes its list with Escape', async () => {
  window.api = { learnings: vi.fn(async () => [lesson('1', '2026-01-01', 'One thing')]) } as unknown as typeof window.api
  render(<GivenLessons session={session} />)
  fireEvent.click(await screen.findByText('1 lesson'))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})
