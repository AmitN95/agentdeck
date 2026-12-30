// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { TeamInfo } from '../../shared/types'
import { TeamDialog } from './TeamDialog'
import { stubApi } from './test/dom'

const down = (why = 'server is down') => vi.fn(() => Promise.reject(new Error(why)))
const info = { ok: true, role: 'member', name: 'A', team: 'Acme', features: ['claims', 'help', 'board'] } as unknown as TeamInfo
const open = (api: Record<string, unknown> = {}, props: Partial<ComponentProps<typeof TeamDialog>> = {}, backend = 'selfhosted') => {
  stubApi({
    teams: vi.fn(async () => ({ user: 'A', teams: [{ id: 't1', name: 'Acme', ok: true, pending: 0, backend, user: 'A' }] })),
    teamInfo: vi.fn(async () => info),
    teamPresence: vi.fn(async () => []),
    reviewAsks: vi.fn(async () => []),
    settings: vi.fn(async () => ({ settings: { shareTokens: false } })),
    ...api
  })
  render(<TeamDialog onClose={vi.fn()} initial={{ name: 'team', id: 't1' }} {...props} />)
}

describe('the team window when something does not answer', () => {
  it('a team that is no longer here leads to your teams', async () => {
    open({}, { initial: { name: 'team', id: 'left-it' } })
    await userEvent.click(await screen.findByRole('button', { name: 'Show your teams' }))
    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeTruthy()
  })

  it('says why a team could not be read, and Try again reads it', async () => {
    const teamInfo = vi.fn(async () => info).mockRejectedValueOnce(new Error('server is down'))
    open({ teamInfo })
    expect(await screen.findByText(/could not be read: server is down/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Team board' })).toBeTruthy()
    expect(screen.queryByText(/could not be read/)).toBeNull()
  })

  it('does not say nobody is working when it cannot tell', async () => {
    open({ teamPresence: down(), reviewAsks: down() })
    expect(await screen.findByText(/Cannot check who is working/)).toBeTruthy()
    expect(screen.queryByText(/No teammate has a session running/)).toBeNull()
  })

  it('says why the sharing rules could not be read', async () => {
    open({ repoRules: down('rules are away') }, { initial: { name: 'team', id: 't1', section: 'rules' } })
    expect(await screen.findByText('rules are away')).toBeTruthy()
  })

  it('token sharing goes back to off when it could not be saved', async () => {
    const setSettings = down('disk is full')
    open({ setSettings, settings: down() })
    const box = (await screen.findByRole('checkbox', { name: /Share my token counts/ })) as HTMLInputElement
    await userEvent.click(box)
    expect(await screen.findByText('disk is full')).toBeTruthy()
    expect(setSettings).toHaveBeenCalledWith({ shareTokens: true })
    expect(box.checked).toBe(false)
  })

  it('a Supabase team shows its shared code, or why it cannot', async () => {
    const shareCode = vi.fn(async (_id: string) => 'code-123').mockRejectedValueOnce(new Error('no key here'))
    open({ shareCode }, { initial: { name: 'team', id: 't1', section: 'people' } }, 'cloud')
    await userEvent.click(await screen.findByRole('button', { name: 'Show invite code' }))
    expect(await screen.findByText('no key here')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Show invite code' }))
    await waitFor(() => expect(document.body.textContent).toContain('code-123'))
  })

  it('Show Help opens the app’s Help for this team', async () => {
    const onHelp = vi.fn()
    open({}, { onHelp })
    await userEvent.click(await screen.findByRole('button', { name: 'Show Help' }))
    expect(onHelp).toHaveBeenCalledWith('t1')
  })
})

it('Check again works after a check for Docker that failed', async () => {
  const prerequisites = vi.fn(async () => ({ docker: true, dockerRunning: true })).mockRejectedValueOnce(new Error('timed out'))
  open({ prerequisites, projectDir: down() }, { initial: { name: 'create', where: 'local' } })
  const start = (await screen.findByRole('button', { name: 'Start team server' })) as HTMLButtonElement
  await waitFor(() => expect(prerequisites).toHaveBeenCalledTimes(1))
  expect(start.disabled).toBe(true)
  await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
  await waitFor(() => expect(start.disabled).toBe(false))
})
