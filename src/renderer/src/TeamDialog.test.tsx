// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Member, TeamInfo, TeamSummary, TeamsView } from '../../shared/types'
import { stubApi } from './test/dom'
import { TeamDialog } from './TeamDialog'

const team: TeamSummary = { id: 't1', name: 'Acme Corp', backend: 'selfhosted', user: 'Amit', ok: true, pending: 0 } as TeamSummary
const view: TeamsView = { user: 'Amit', teams: [{ id: 'personal', name: 'Personal', backend: 'local', user: 'Amit', ok: true, pending: 0 } as TeamSummary, team] } as TeamsView
const member = (name: string, role: 'admin' | 'member' = 'member', revoked = false): Member => ({ id: `id-${name}`, name, role, createdAt: '2026-12-01T10:00:00.000Z', revoked })
const info = (role: 'admin' | 'member', owner = false): TeamInfo => ({ ok: true, role, owner, name: 'Amit', team: 'Acme Corp' }) as TeamInfo

/** The section each group of tests looks at. */
let at: 'now' | 'people' | 'rules' | 'setup' = 'now'

function open(opts: { info: TeamInfo; members?: Member[]; api?: Record<string, unknown> }) {
  let members = opts.members ?? []
  const calls = stubApi({
    teams: vi.fn(() => Promise.resolve(view)),
    teamInfo: vi.fn(() => Promise.resolve(opts.info)),
    members: vi.fn(() => Promise.resolve(members)),
    repoRules: vi.fn(() => Promise.resolve([])),
    mcpEndpoint: vi.fn(() => Promise.resolve(null)),
    setMemberRole: vi.fn((_t: string, id: string, role: 'admin' | 'member') => {
      members = members.map((m) => (m.id === id ? { ...m, role } : m))
      return Promise.resolve()
    }),
    revokeMember: vi.fn((_t: string, id: string) => {
      members = members.map((m) => (m.id === id ? { ...m, revoked: true } : m))
      return Promise.resolve()
    }),
    leaveTeam: vi.fn(() => Promise.resolve()),
    ...opts.api
  })
  const onClose = vi.fn()
  render(<TeamDialog onClose={onClose} initial={{ name: 'team', id: 't1', section: at }} />)
  return { calls, onClose }
}
const row = (name: string) => screen.getByText(name, { selector: 'span' }).closest('.member') as HTMLElement
const buttonsIn = (el: HTMLElement) => within(el).queryAllByRole('button').map((b) => b.textContent)

describe('team screen: old versions and old servers', () => {
  beforeEach(() => void (at = 'setup'))
  const old = [{ kind: 'skill' as const, id: 'v1', name: 'release-notes', preview: 'the old text', author: 'Dana', createdAt: '2026-12-01T00:00:00.000Z' }]

  it('shows the admin what was replaced and restores it', async () => {
    const restoreVersion = vi.fn(() => Promise.resolve())
    open({ info: { ...info('admin'), features: ['claims', 'versions'] }, api: { oldVersions: vi.fn(() => Promise.resolve(old)), restoreVersion } })
    await userEvent.click(await screen.findByText('Previous versions'))
    await userEvent.click(screen.getByText('release-notes'))
    expect(screen.getByText('the old text')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }))
    expect(restoreVersion).toHaveBeenCalledWith('t1', 'skill', 'v1')
    expect(screen.queryByText(/older than the app/)).toBeNull()
  })

  it('says why old versions could not be read or restored', async () => {
    const features = ['claims', 'versions']
    open({ info: { ...info('admin'), features }, api: { oldVersions: vi.fn(() => Promise.reject(new Error('server is down'))) } })
    await userEvent.click(await screen.findByText('Previous versions'))
    expect(screen.getByRole('alert').textContent).toContain('server is down')
    cleanup()
    open({ info: { ...info('admin'), features }, api: { oldVersions: vi.fn(() => Promise.resolve(old)), restoreVersion: vi.fn(() => Promise.reject(new Error('no such old version'))) } })
    await userEvent.click(await screen.findByText('Previous versions'))
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }))
    expect((await screen.findByRole('alert')).textContent).toContain('no such old version')
  })

  it("gives a remote agent its own token, and says when an older server cannot", async () => {
    const mcpEndpoint = vi.fn(() => Promise.resolve({ url: 'http://team.test/mcp', token: 'mine-123' }))
    open({ info: info('admin'), api: { mcpEndpoint, agentToken: vi.fn(() => Promise.resolve('agent_abc')) } })
    await userEvent.click(await screen.findByRole('button', { name: 'Show how to connect' }))
    // The web environment's variables, the claude.ai connector's token and the two terminal commands.
    expect(await screen.findAllByText(/agent_abc/)).toHaveLength(4)
    expect(screen.queryByText(/mine-123/)).toBeNull()
    cleanup()
    open({ info: info('admin'), api: { mcpEndpoint, agentToken: vi.fn(() => Promise.resolve(null)) } })
    await userEvent.click(await screen.findByRole('button', { name: 'Show how to connect' }))
    expect(await screen.findByText(/older than the app, so the command contains your own token/)).toBeTruthy()
    // Your own token never goes to a cloud environment or claude.ai.
    expect(screen.queryByRole('button', { name: 'claude.ai chat' })).toBeNull()
    cleanup()
    open({ info: info('admin'), api: { mcpEndpoint, agentToken: vi.fn(() => Promise.reject(new Error('server is down'))) } })
    await userEvent.click(await screen.findByRole('button', { name: 'Show how to connect' }))
    expect((await screen.findByRole('alert')).textContent).toContain('server is down')
  })

  it('says when the server needs updating', async () => {
    open({ info: info('member') })
    expect(await screen.findByText(/older than the app/)).toBeTruthy()
  })
})

describe('team screen: who sees what', () => {
  beforeEach(() => void (at = 'people'))
  it('the creator sees Make admin and Remove on every member, and Remove admin on admins', async () => {
    open({ info: info('admin', true), members: [member('Dana'), member('Rita', 'admin')] })
    await screen.findByText('Dana')
    expect(buttonsIn(row('Dana'))).toEqual(['Make admin', 'Remove'])
    expect(buttonsIn(row('Rita'))).toEqual(['Remove admin', 'Remove'])
    expect(within(row('Rita')).getByText('Admin')).toBeTruthy()
    expect(screen.getByText(/creator and admin/)).toBeTruthy()
  })

  it('a promoted admin can remove members but cannot make admins or touch another admin', async () => {
    open({ info: info('admin', false), members: [member('Dana'), member('Rita', 'admin')] })
    await screen.findByText('Dana')
    expect(buttonsIn(row('Dana'))).toEqual(['Remove'])
    expect(buttonsIn(row('Rita'))).toEqual([]) // nothing to click on another admin
    expect(screen.getByText(/\(admin\)/)).toBeTruthy()
    expect(screen.queryByText(/creator and admin/)).toBeNull()
  })

  it('a member sees no invites, no member list and is told whom to ask', async () => {
    const { calls } = open({ info: info('member'), members: [member('Dana')] })
    await screen.findByText(/Ask your team admin/)
    expect(screen.queryByText('Invite someone')).toBeNull()
    expect(screen.queryByText('Members')).toBeNull()
    expect(calls.members).not.toHaveBeenCalled()
  })

  it('a team whose host has its own members lists them, and offers nothing the server would refuse', async () => {
    open({ info: { ...info('admin', true), hostMembers: true }, members: [member('Dana'), member('Rita', 'admin')] })
    await screen.findByText('Dana')
    expect([...buttonsIn(row('Dana')), ...buttonsIn(row('Rita'))]).toEqual([])
    expect(screen.queryByText('Invite someone')).toBeNull()
    expect(screen.getByText(/service that hosts this team/)).toBeTruthy()
    cleanup()
    open({ info: { ...info('member'), hostMembers: true } })
    expect(await screen.findByText(/service that hosts this team/)).toBeTruthy()
    expect(screen.queryByText(/Ask your team admin/)).toBeNull()
  })

  it('offers no board where the host has no board page', async () => {
    open({ info: { ...info('member'), features: ['claims', 'board'], boardPage: false } })
    await screen.findByText(/Ask your team admin/)
    expect(screen.queryByRole('button', { name: 'Open team board' })).toBeNull()
  })

  it('does not list people who were removed, and says when nobody is left', async () => {
    open({ info: info('admin', true), members: [member('Gone', 'member', true)] })
    expect(await screen.findByText(/Nobody yet/)).toBeTruthy()
    expect(screen.queryByText('Gone')).toBeNull()
  })
})

describe('changing an admin or removing a member asks first', () => {
  beforeEach(() => void (at = 'people'))
  it('Make admin: nothing happens until the creator confirms, then the badge appears', async () => {
    const { calls } = open({ info: info('admin', true), members: [member('Dana')] })
    await screen.findByText('Dana')
    await userEvent.click(within(row('Dana')).getByRole('button', { name: 'Make admin' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Make Dana an admin?' })
    expect(within(dialog).getByText(/invite and remove members/)).toBeTruthy()
    expect(calls.setMemberRole).not.toHaveBeenCalled()
    expect(within(dialog).queryByRole('textbox')).toBeNull() // no typing needed for this one
    await userEvent.click(within(dialog).getByRole('button', { name: 'Make admin' }))
    expect(calls.setMemberRole).toHaveBeenCalledWith('t1', 'id-Dana', 'admin')
    await waitFor(() => expect(within(row('Dana')).getByText('Admin')).toBeTruthy())
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('Remove admin goes back to member', async () => {
    const { calls } = open({ info: info('admin', true), members: [member('Rita', 'admin')] })
    await screen.findByText('Rita')
    await userEvent.click(within(row('Rita')).getByRole('button', { name: 'Remove admin' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Remove Rita as admin?' })
    expect(within(dialog).getByText(/back to being a member/)).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove admin' }))
    expect(calls.setMemberRole).toHaveBeenCalledWith('t1', 'id-Rita', 'member')
    await waitFor(() => expect(within(row('Rita')).queryByText('Admin')).toBeNull())
  })

  it('Cancel leaves everything as it was', async () => {
    const { calls } = open({ info: info('admin', true), members: [member('Dana')] })
    await screen.findByText('Dana')
    await userEvent.click(within(row('Dana')).getByRole('button', { name: 'Make admin' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(calls.setMemberRole).not.toHaveBeenCalled()
  })

  it('Remove asks, warns that their code stops working, and removes them from the list', async () => {
    const { calls } = open({ info: info('admin', false), members: [member('Dana')] })
    await screen.findByText('Dana')
    await userEvent.click(within(row('Dana')).getByRole('button', { name: 'Remove' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Remove Dana?' })
    expect(within(dialog).getByText(/stop working at once/)).toBeTruthy()
    expect(calls.revokeMember).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(calls.revokeMember).toHaveBeenCalledWith('t1', 'id-Dana')
    await waitFor(() => expect(screen.queryByText('Dana', { selector: 'span' })).toBeNull())
  })

  it('shows the server’s reason when it refuses, without the Electron prefix', async () => {
    open({
      info: info('admin', true),
      members: [member('Dana')],
      api: { setMemberRole: vi.fn(() => Promise.reject(new Error("Error invoking remote method 'team:setRole': Error: only the team's creator can make someone an admin"))) }
    })
    await screen.findByText('Dana')
    await userEvent.click(within(row('Dana')).getByRole('button', { name: 'Make admin' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Make admin' }))
    const err = await screen.findByText(/only the team's creator can make someone an admin/)
    expect(err.textContent).not.toMatch(/Error invoking/)
    expect(err.className).toBe('error')
  })
})

describe('leaving a team', () => {
  beforeEach(() => void (at = 'setup'))
  it('needs the team name typed, and only then leaves', async () => {
    const { calls } = open({ info: info('member') })
    await screen.findByRole('button', { name: 'Leave team' })
    await userEvent.click(screen.getByRole('button', { name: /Leave team/ }))
    const dialog = screen.getByRole('alertdialog', { name: 'Leave Acme Corp?' })
    const leave = within(dialog).getByRole('button', { name: 'Leave team' }) as HTMLButtonElement
    expect(leave.disabled).toBe(true)
    expect(within(dialog).getByText(/become Personal/)).toBeTruthy()
    await userEvent.type(within(dialog).getByRole('textbox'), 'Acme')
    expect(leave.disabled).toBe(true)
    await userEvent.type(within(dialog).getByRole('textbox'), ' Corp')
    expect(leave.disabled).toBe(false)
    await userEvent.click(leave)
    expect(calls.leaveTeam).toHaveBeenCalledWith('t1')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull()) // the question closes with the team
  })

  it('does nothing when cancelled', async () => {
    const { calls } = open({ info: info('member') })
    await screen.findByRole('button', { name: 'Leave team' })
    await userEvent.click(screen.getByRole('button', { name: /Leave team/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(calls.leaveTeam).not.toHaveBeenCalled()
  })
})

describe('inviting', () => {
  beforeEach(() => void (at = 'people'))
  it('creates an invite for a name, shows the code, and warns when the server is plain HTTP', async () => {
    const code = 'adk1_' + Buffer.from(JSON.stringify({ u: 'http://192.168.1.5:8787', t: 'x', k: 'selfhosted' })).toString('base64url')
    const { calls } = open({ info: info('admin', true), api: { inviteMember: vi.fn(() => Promise.resolve(code)) } })
    await screen.findByText('Invite someone')
    const create = screen.getByRole('button', { name: 'Create invite' }) as HTMLButtonElement
    expect(create.disabled).toBe(true)
    await userEvent.type(screen.getByPlaceholderText('Their name'), '  Dana  ')
    await userEvent.click(create)
    expect(calls.inviteMember).toHaveBeenCalledWith('t1', 'Dana')
    expect(await screen.findByText(code)).toBeTruthy()
    expect(screen.getByText(/plain HTTP/)).toBeTruthy()
  })

  it('Escape asks before it takes away a code that is shown once', async () => {
    const { onClose } = open({ info: info('admin', true), api: { inviteMember: vi.fn(() => Promise.resolve('adk1_once')) } })
    await userEvent.type(await screen.findByPlaceholderText('Their name'), 'Dana')
    await userEvent.click(screen.getByRole('button', { name: 'Create invite' }))
    await screen.findByText('adk1_once')
    await userEvent.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText(/shown only once/, { selector: '.confirm p' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByText('adk1_once')).toBeTruthy()
  })

  it('does not create an invite for a blank name', async () => {
    const { calls } = open({ info: info('admin', true) })
    await screen.findByText('Invite someone')
    await userEvent.type(screen.getByPlaceholderText('Their name'), '   ')
    expect((screen.getByRole('button', { name: 'Create invite' }) as HTMLButtonElement).disabled).toBe(true)
    expect(calls.inviteMember).not.toHaveBeenCalled()
  })

  it('shows why an invite failed', async () => {
    open({ info: info('admin', true), api: { inviteMember: vi.fn(() => Promise.reject(new Error('Cannot reach 127.0.0.1:8787: fetch failed'))) } })
    await screen.findByText('Invite someone')
    await userEvent.type(screen.getByPlaceholderText('Their name'), 'Dana')
    await userEvent.click(screen.getByRole('button', { name: 'Create invite' }))
    expect(await screen.findByText(/Cannot reach 127.0.0.1:8787/)).toBeTruthy()
  })
})

describe('team list', () => {
  beforeEach(() => void (at = 'now'))
  it('names an offline team’s reason and what waits to upload', async () => {
    stubApi({
      teams: vi.fn(() => Promise.resolve({ ...view, teams: [view.teams[0], { ...team, ok: false, error: 'Cannot reach team.example.com', pending: 3 }] })),
      teamInfo: vi.fn(() => Promise.resolve(null))
    })
    render(<TeamDialog onClose={() => {}} />)
    expect(await screen.findByRole('navigation', { name: 'Teams and sections' })).toBeTruthy()
    expect(screen.getByText(/offline: Cannot reach team.example.com/)).toBeTruthy()
    expect(screen.getByText(/3 lesson\(s\) waiting to upload/)).toBeTruthy()
    expect(screen.queryByText('Personal')).toBeNull()
  })
})

describe('team screen: the board', () => {
  beforeEach(() => void (at = 'now'))
  it('opens the team’s Help page', async () => {
    const openHelp = vi.fn(() => Promise.reject(new Error('no web address')))
    open({ info: { ...info('member'), features: ['claims', 'help'] }, api: { openHelp } })
    await userEvent.click(await screen.findByRole('button', { name: 'Open team Help in the browser' }))
    expect(openHelp).toHaveBeenCalled()
    expect((await screen.findByRole('alert')).textContent).toContain('no web address')
  })

  it('opens it, and shares token counts only when asked', async () => {
    const openBoard = vi.fn(() => Promise.reject(new Error('no web address')))
    const setSettings = vi.fn(() => Promise.resolve({}))
    open({ info: { ...info('member'), features: ['claims', 'board'] }, api: { openBoard, setSettings, settings: vi.fn(() => Promise.resolve({ settings: { shareTokens: false } })) } })
    const share = await screen.findByRole('checkbox', { name: /Share my token counts/ })
    expect((share as HTMLInputElement).checked).toBe(false)
    await userEvent.click(share)
    expect(setSettings).toHaveBeenCalledWith({ shareTokens: true })
    await userEvent.click(screen.getByRole('button', { name: 'Open team board' }))
    expect((await screen.findByRole('alert')).textContent).toContain('no web address')
  })
})

describe('joining by invite code', () => {
  const code = (u: string, ssh?: string) => `adk1_${btoa(JSON.stringify({ u, t: 'x', k: 'selfhosted', n: 'A', ...(ssh && { s: { host: ssh } }) }))}`

  it('says where the code leads before you join, and when the way there is not encrypted', async () => {
    stubApi({ teams: vi.fn(() => Promise.resolve(view)) })
    const user = userEvent.setup()
    render(<TeamDialog onClose={() => {}} />)
    await user.click(await screen.findByRole('button', { name: /Add a team/ }))
    await user.click(await screen.findByRole('button', { name: /Join a team/ }))
    const box = screen.getByLabelText('Invite code')
    await user.type(box, code('http://teams.example.com:8787'))
    expect(screen.getByText(/Connects to teams\.example\.com:8787\..*plain HTTP/)).toBeTruthy()
    await user.clear(box)
    await user.type(box, code('https://teams.example.com'))
    expect(screen.getByText('Connects to teams.example.com.')).toBeTruthy()
    await user.clear(box)
    await user.type(box, code('http://127.0.0.1:8787', 'studio.local'))
    expect(screen.getByText('Connects over SSH to studio.local.')).toBeTruthy()
    // Discarding on the way back leaves the question behind, not on top of the step before.
    await user.click(screen.getByRole('button', { name: /Back/ }))
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(await screen.findByRole('button', { name: /Join a team/ })).toBeTruthy()
  })
})

describe('team screen: a removed member’s data', () => {
  beforeEach(() => void (at = 'people'))

  it('is erased only on request, after saying what goes and what stays', async () => {
    const eraseMember = vi.fn(() => Promise.resolve())
    open({ info: { ...info('admin'), features: ['erase'] }, members: [member('Dana', 'member', true)], api: { eraseMember } })
    await userEvent.click(await screen.findByRole('button', { name: 'Erase data…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Erase data…' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Erase Dana’s data?' })
    expect(within(dialog).getByText(/Their name stays on lessons/)).toBeTruthy()
    expect(eraseMember).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Erase data' }))
    expect(eraseMember).toHaveBeenCalledWith('t1', 'id-Dana')
  })
})
