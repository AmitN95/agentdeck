// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StoppedNotice } from './StoppedNotice'

afterEach(cleanup)

describe('a session that is not running', () => {
  it('says so under the terminal, with the exit code, and offers to resume', async () => {
    const resume = vi.fn()
    const { rerender, container } = render(<StoppedNotice session={{ status: 'exited', exitCode: 1 }} onResume={resume} />)
    expect(screen.getByRole('heading').textContent).toBe('Stopped with an error (code 1)')
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(resume).toHaveBeenCalled()
    rerender(<StoppedNotice session={{ status: 'exited' }} busy onResume={resume} />)
    expect(screen.getByRole('heading').textContent).toBe('Session stopped')
    expect((screen.getByRole('button', { name: 'Resuming…' }) as HTMLButtonElement).disabled).toBe(true)
    rerender(<StoppedNotice session={{ status: 'exited', exitCode: 0 }} onResume={resume} />)
    expect(screen.getByRole('heading').textContent).toBe('Agent finished')
    rerender(<StoppedNotice session={{ status: 'running' }} onResume={resume} />)
    expect(container.textContent).toBe('')
  })
})
