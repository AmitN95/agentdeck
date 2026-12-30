// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { Session } from '../../shared/types'
import { SessionStats } from './SessionStats'
import { stubApi } from './test/dom'

const session = { id: 's', agent: 'claude', status: 'waiting', attention: 'done', createdAt: Date.now(), statusSince: Date.now() - 60_000, timing: { working: 1000, waiting: 0, waits: 1 } } as Session

it('a session nobody has used yet is not said to wait for you', () => {
  stubApi()
  const v = render(<SessionStats session={{ ...session, idle: true }} />)
  expect(screen.queryByText(/waited for you/)).toBeNull()
  v.rerender(<SessionStats session={session} />)
  expect(screen.getByText(/waited for you/)).toBeTruthy()
})
