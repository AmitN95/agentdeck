// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { animateLeaving, LEAVE_MS } from './leave'

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

it('leaves a still, unreachable copy of a closed dialog until the animation is over', async () => {
  vi.useFakeTimers()
  const stop = animateLeaving(document.body)
  document.body.innerHTML = '<div class="modal-bg"><div class="modal" role="dialog" id="d">Hello</div></div><p>other</p>'
  document.querySelector('p')!.remove()
  document.querySelector('.modal-bg')!.remove()
  await Promise.resolve()
  const ghost = document.querySelector('.modal-bg.ghost')!
  expect(ghost.textContent).toBe('Hello')
  expect(ghost.getAttribute('aria-hidden')).toBe('true')
  expect(document.querySelector('[role="dialog"], #d')).toBeNull()
  expect(document.querySelector('p')).toBeNull()
  vi.advanceTimersByTime(LEAVE_MS)
  await Promise.resolve()
  expect(document.querySelector('.modal-bg')).toBeNull()
  stop()
})
