// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Session } from '../../shared/types'
import { AskedOfYou } from './AskedOfYou'
import { AskReview } from './AskReview'

afterEach(cleanup)

const session = { id: 'a', teamId: 't1', pr: 'https://github.com/a/b/pull/1' } as Session

it('asks the chosen teammate, and is not offered without a pull request or a team', async () => {
  const askReview = vi.fn(async () => {})
  window.api = { teammates: vi.fn(async () => [{ id: 'u2', name: 'Omer' }]), askReview } as unknown as typeof window.api
  render(<AskReview session={session} />)
  fireEvent.click(screen.getByText('Ask for review'))
  fireEvent.click(await screen.findByText('Omer'))
  expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Asked Omer.')
  expect(askReview).toHaveBeenCalledWith('a', 'u2')
  cleanup()
  for (const s of [{ ...session, pr: undefined }, { ...session, pr: 'https://github.com/a/b/compare/main...x?expand=1' }, { ...session, teamId: 'personal' }, { ...session, hidden: true }]) expect(render(<AskReview session={s} />).container.textContent).toBe('')
})

it('lists what was asked of you, drops what is done, and keeps it when that fails', async () => {
  const reviewDone = vi.fn(async () => {}).mockRejectedValueOnce(new Error('server is down'))
  const ask = { id: '1', from: 'Dana', repo: 'github.com/a/shop', pr: 'https://x.test/1', title: 'Coupons', teamId: 't1', teamName: 'Acme' }
  window.api = { reviewAsks: vi.fn(async () => [ask]), reviewDone } as unknown as typeof window.api
  const { container } = render(<AskedOfYou />)
  expect((await screen.findByRole('link')).getAttribute('href')).toBe(ask.pr)
  fireEvent.click(screen.getByText('Done'))
  expect((await screen.findByRole('alert')).textContent).toBe('server is down')
  expect(screen.getByRole('link')).toBeTruthy()
  fireEvent.click(screen.getByText('Done'))
  expect(reviewDone).toHaveBeenCalledWith('t1', '1')
  await waitFor(() => expect(container.textContent).toBe(''))
})

it('says why when the team cannot be asked, and when sending fails', async () => {
  window.api = { teammates: vi.fn(async () => Promise.reject(new Error('Update the server.'))) } as unknown as typeof window.api
  render(<AskReview session={session} />)
  fireEvent.click(screen.getByText('Ask for review'))
  expect((await screen.findByRole('status')).textContent).toBe('Update the server.')
  cleanup()
  window.api = { teammates: vi.fn(async () => [{ id: 'u2', name: 'Omer' }]), askReview: vi.fn(async () => Promise.reject(new Error('Not sent.'))) } as unknown as typeof window.api
  render(<AskReview session={session} />)
  fireEvent.click(screen.getByText('Ask for review'))
  fireEvent.click(await screen.findByText('Omer'))
  expect((await screen.findByRole('status')).textContent).toBe('Not sent.')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})
