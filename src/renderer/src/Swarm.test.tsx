// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SwarmView } from '../../shared/types'
import { Swarm } from './Swarm'
import './test/dom'

const view: SwarmView = {
  leadId: 'p',
  title: 'checkout',
  stuck: true,
  use: { startedAt: Date.now(), base: {}, used: {} },
  members: [
    { sessionId: 'p', name: 'lead', title: 'checkout', state: 'idle' },
    { sessionId: 'w', name: 'worker-1', title: 'api', state: 'done' }
  ],
  messages: [{ id: '1', from: 'worker-1', to: 'lead', type: 'done', text: 'api is in', at: 0 }]
}

describe('the swarm view', () => {
  it('shows members and messages, offers only open members, and pauses', async () => {
    const swarmPause = vi.fn(async () => {})
    ;(window as unknown as { api: unknown }).api = { swarmPause }
    render(<Swarm swarm={view} onOpen={() => {}} onChanged={() => {}} onClose={() => {}} />)
    const body = document.body.textContent!
    expect(body).toContain('api')
    expect(body).toContain('api is in')
    expect(body).toContain('Everyone is waiting')
    expect([...document.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Everyone', 'Lead'])
    ;fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    expect(swarmPause).toHaveBeenCalledWith('p')
  })
})
