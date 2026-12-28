// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Session } from '../../shared/types'
import { AwayCard, hasAwayNews, useAway } from './Away'

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const session = { id: 'a', title: 'Fix rounding', repoKey: 'local/pay', agent: 'claude', status: 'waiting', statusSince: 5 } as Session

it('remembers a long absence until it is dismissed, and ignores a short one', () => {
  localStorage.setItem('agentdeck.lastSeen', String(Date.now() - 60_000))
  expect(renderHook(useAway).result.current[0]).toBeNull()
  const left = Date.now() - 3 * 3600_000
  localStorage.setItem('agentdeck.lastSeen', String(left))
  const { result } = renderHook(useAway)
  expect(result.current[0]).toBe(left)
  expect(renderHook(useAway).result.current[0]).toBe(left)
  act(() => result.current[1]())
  expect(result.current[0]).toBeNull()
  expect(localStorage.getItem('agentdeck.awaySince')).toBeNull()
})

it('opens a session from the card, and shows nothing when there is no news', () => {
  const onOpen = vi.fn()
  const onDone = vi.fn()
  render(<AwayCard sessions={[session]} since={1} onOpen={onOpen} onDone={onDone} />)
  fireEvent.click(screen.getByText('Fix rounding'))
  fireEvent.click(screen.getByText('Got it'))
  expect(onOpen).toHaveBeenCalledWith('a')
  expect(onDone).toHaveBeenCalled()
  cleanup()
  expect(render(<AwayCard sessions={[]} since={1} onOpen={onOpen} onDone={onDone} />).container.textContent).toBe('')
  expect([hasAwayNews([session], 1), hasAwayNews([], 1), hasAwayNews([session], null)]).toEqual([true, false, false])
})
