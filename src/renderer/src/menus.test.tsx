// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TeamQueues } from '../../shared/sharedqueue'
import { Notifications } from './Notifications'
import { Queue } from './Queue'
import { SharedQueues } from './SharedQueues'
import { TeamSkills } from './Skills'
import { TeamTools } from './TeamTools'
import { stubApi } from './test/dom'

afterEach(cleanup)

describe('the team tabs without a team', () => {
  it('say what they are for and offer to add one', async () => {
    stubApi({ skills: vi.fn(async () => ({ local: [], teams: [] })), teamTools: vi.fn(async () => []) })
    const add = vi.fn()
    render(
      <>
        <TeamSkills onAddTeam={add} />
        <TeamTools mine={[]} version={0} onAddTeam={add} />
      </>
    )
    expect(await screen.findByText('Team skills need a team')).toBeTruthy()
    expect(await screen.findByText('Team tools need a team')).toBeTruthy()
    await userEvent.click(screen.getAllByRole('button', { name: 'Add a team' })[0])
    expect(add).toHaveBeenCalled()
  })

  it('say what went wrong instead of staying blank', async () => {
    stubApi({ skills: vi.fn(() => Promise.reject(new Error('no skills'))), teamTools: vi.fn(() => Promise.reject(new Error('no tools'))) })
    render(
      <>
        <TeamSkills />
        <TeamTools mine={[]} version={0} />
      </>
    )
    expect(await screen.findByText('no skills')).toBeTruthy()
    expect(await screen.findByText('no tools')).toBeTruthy()
  })
})

describe('the task queue', () => {
  it('clears the finished tasks and leaves the rest', async () => {
    const task = (id: string, status: string) => ({ id, status, title: id, prompt: id, repo: '/r', agent: 'claude' })
    const api = stubApi({
      queue: vi.fn(async () => ({ tasks: [task('one', 'done'), task('two', 'done'), task('three', 'proposed')], paused: false, spentTokens: 0 })),
      settings: vi.fn(async () => ({ settings: { queueTokenBudget: 0 } })),
      queueRemove: vi.fn(async () => {})
    })
    render(<Queue sessions={[]} onOpen={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Clear finished' }))
    expect(api.queueRemove.mock.calls.map((c) => c[0])).toEqual(['one', 'two'])
  })
})

describe('deleting a shared plan', () => {
  const team: TeamQueues = {
    teamId: 't',
    teamName: 'Team',
    me: 'me',
    people: [],
    queues: [{ id: 'q', name: 'Plan', repo: 'github.com/a/b', owner: 'me', members: [], tasks: [{ id: 'a', title: 'Fix', prompt: 'Fix', agent: 'claude', assignee: 'me' }], started: false, share: false, replies: [], hash: 'h', claimHash: 'c', mine: 'none', consent: { send: false, receive: false } }]
  }

  it('asks first, and Escape backs out of the question only', async () => {
    const api = stubApi({ sharedQueueRemove: vi.fn(async () => {}) })
    const user = userEvent.setup()
    render(<SharedQueues teams={[team]} projects={[]} onProjects={() => {}} onEdit={() => {}} onChanged={() => {}} />)
    await user.click(screen.getByText('Plan'))
    await user.click(screen.getByRole('button', { name: 'Delete…' }))
    expect(api.sharedQueueRemove).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Plan' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Delete…' }))
    await user.click(screen.getByRole('button', { name: 'Delete plan' }))
    expect(api.sharedQueueRemove).toHaveBeenCalledWith('t', 'q')
  })
})

describe('the notifications panel', () => {
  it('shows the text of a refused lesson and copies it', async () => {
    const copy = vi.fn(async () => {})
    const notice = { id: 'n', kind: 'lesson', title: 'Acme refused a lesson', body: 'It was not sent.', text: 'the lesson itself', command: { type: 'notifications' }, at: Date.now(), read: false }
    stubApi({ copy, notices: vi.fn(async () => [notice]), onNotices: vi.fn(() => () => {}), noticeRead: vi.fn(async () => {}) })
    render(<Notifications onOpen={() => {}} />)
    await act(async () => void window.dispatchEvent(new Event('agentdeck:notifications')))
    expect(screen.getByText('the lesson itself')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(copy).toHaveBeenCalledWith('the lesson itself')
    expect(await screen.findByRole('button', { name: 'Copied ✓' })).toBeTruthy()
    expect(screen.getByText('the lesson itself').tabIndex).toBe(0)
  })

  it('asks before discarding a refused lesson, and Clear all is not offered for it alone', async () => {
    const noticeDismiss = vi.fn(async () => {})
    const notice = { id: 'n', kind: 'lesson', title: 'Acme refused a lesson', body: 'It was not sent.', text: 'the lesson itself', command: { type: 'notifications' }, at: Date.now(), read: false }
    stubApi({ noticeDismiss, notices: vi.fn(async () => [notice]), onNotices: vi.fn(() => () => {}) })
    render(<Notifications onOpen={() => {}} />)
    await act(async () => void window.dispatchEvent(new Event('agentdeck:notifications')))
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss Acme refused a lesson' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(noticeDismiss).not.toHaveBeenCalled()
    // The panel behind is still open.
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss Acme refused a lesson' }))
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(noticeDismiss).toHaveBeenCalledWith('n')
  })

  it('opens from the menu bar, takes focus and closes with Escape', async () => {
    stubApi({ notices: vi.fn(async () => []), onNotices: vi.fn(() => () => {}) })
    render(<Notifications onOpen={() => {}} />)
    await act(async () => void window.dispatchEvent(new Event('agentdeck:notifications')))
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Notifications' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
