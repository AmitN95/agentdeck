// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Queue } from './Queue'
import { stubApi } from './test/dom'

it('is one bar in the sidebar that opens the queue, and Escape closes it', async () => {
  const task = (id: string, status: string) => ({ id, title: `Task ${id}`, prompt: id, status })
  stubApi({ settings: vi.fn(() => Promise.resolve({ settings: {} })), queue: vi.fn(() => Promise.resolve({ tasks: [task('a', 'queued'), task('b', 'proposed')], paused: false, spentTokens: 0 })) })
  render(<Queue compact sessions={[]} onOpen={vi.fn()} />)
  const bar = screen.getByRole('button', { name: /Task queue/ })
  await screen.findByText('1 next')
  expect(screen.getByText('1 to approve')).toBeTruthy()
  expect(screen.queryByText('Task a')).toBeNull()
  fireEvent.click(bar)
  expect(await screen.findByText('Task a')).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByText('Task a')).toBeNull()
})
