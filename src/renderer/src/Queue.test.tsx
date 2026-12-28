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
  bar.focus()
  await screen.findByText('1 next')
  expect(screen.getByText('1 to approve')).toBeTruthy()
  expect(screen.queryByText('Task a')).toBeNull()
  fireEvent.click(bar)
  expect(await screen.findByText('Task a')).toBeTruthy()
  // It takes the keyboard while open and hands it back to the bar.
  await vi.waitFor(() => expect(screen.getByRole('dialog', { name: 'Queued tasks' }).contains(document.activeElement)).toBe(true))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByText('Task a')).toBeNull()
  expect(document.activeElement).toBe(bar)
})

it('pauses or deletes one group and leaves the others, and approves or declines with a click', async () => {
  const task = (id: string, status: string, batch: string) => ({ id, title: `Task ${id}`, prompt: id, status, batch, repo: '/r' })
  const api = stubApi({ settings: vi.fn(() => Promise.resolve({ settings: {} })), queue: vi.fn(() => Promise.resolve({ tasks: [task('a', 'queued', '1'), task('b', 'queued', '2'), task('c', 'proposed', '2')], paused: false, spentTokens: 0 })) })
  render(<Queue compact sessions={[]} onOpen={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /Task queue/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Pause Task a' }))
  expect(api.queueHold).toHaveBeenCalledWith(['a'], true)
  fireEvent.click(screen.getByRole('button', { name: 'Approve Task c' }))
  expect(api.queueApprove).toHaveBeenCalledWith('c')
  fireEvent.click(screen.getByRole('button', { name: 'Reject Task c' }))
  expect(api.queueRemove).toHaveBeenCalledWith('c')
  fireEvent.click(screen.getByRole('button', { name: 'Delete Task b +1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(api.queueRemove).toHaveBeenCalledWith('b')
  expect(api.queueRemove).not.toHaveBeenCalledWith('a')
})

it('keeps the finished parts of a swarm when the finished tasks are cleared', async () => {
  const task = (id: string, status: string, parent?: string) => ({ id, title: `Task ${id}`, prompt: id, status, parent, repo: '/r' })
  const api = stubApi({ settings: vi.fn(() => Promise.resolve({ settings: {} })), queue: vi.fn(() => Promise.resolve({ tasks: [task('part', 'done', 'lead'), task('other', 'running', 'lead'), task('loose', 'done')], paused: false, spentTokens: 0 })) })
  render(<Queue compact sessions={[]} onOpen={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /Task queue/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'Clear finished' }))
  expect(api.queueRemove).toHaveBeenCalledWith('loose')
  expect(api.queueRemove).not.toHaveBeenCalledWith('part')
})

it('shows a task that only waits for you once, not also as an empty batch', async () => {
  const task = (id: string, status: string, batch: string) => ({ id, title: `Task ${id}`, prompt: id, status, batch, repo: '/r' })
  stubApi({ settings: vi.fn(() => Promise.resolve({ settings: {} })), queue: vi.fn(() => Promise.resolve({ tasks: [task('a', 'failed', '1'), task('b', 'proposed', '2')], paused: false, spentTokens: 0 })) })
  render(<Queue compact sessions={[]} onOpen={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /Task queue/ }))
  await screen.findByRole('button', { name: 'Approve Task b' })
  expect(screen.queryByRole('button', { name: /^Delete Task/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Pause Task/ })).toBeNull()
})
