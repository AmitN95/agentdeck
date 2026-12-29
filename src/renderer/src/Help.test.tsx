// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HelpData, HelpTeam } from '../../shared/help'
import { HelpReport, HelpView, useHelp } from './Help'
import { stubApi } from './test/dom'

afterEach(cleanup)

const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
const base = { repo: 'github.com/acme/shop', tags: ['figma'], expiresAt: soon }
const data = (more: Partial<HelpData> = {}): HelpData => ({
  asked: [],
  toHelp: [],
  reported: [],
  settings: { capabilities: ['figma'], askers: null, reads: false, prompts: false },
  teammates: [{ id: 'n', name: 'Noa' }, { id: 'o', name: 'Omer' }],
  canApprove: true,
  apps: [{ id: 'abc', name: 'Laptop', createdAt: soon }],
  notify: null,
  ...more
})
const full = data({
  reported: [{ tag: 'linear', state: 'new', live: true }],
  asked: [
    { ...base, id: 'a1', need: 'Check the S3 bill', hash: 'h1', state: 'waiting', nobody: false, offers: [] },
    { ...base, id: 'a2', need: 'Draw an icon', hash: 'h2', state: 'open', nobody: false, offers: [{ member_id: 'n', name: 'Noa', state: 'offered', confidence: 'high' }] }
  ],
  toHelp: [
    { ...base, id: 't1', from: 'Dana', state: 'open', need: 'Design <b>the</b> error state', hash: 'h3' },
    { ...base, id: 't2', from: 'Lior', state: 'chosen', need: 'Export the SVG', hash: 'h4' },
    { ...base, id: 't3', from: 'Gil', state: 'drafted', need: 'Name the frame', hash: 'h5', report: 'It is Checkout v3', reportHash: 'r5' },
    { ...base, id: 't4', from: 'Tal', state: 'approved', need: 'Copy the text', hash: 'h6' }
  ]
})

const shown = (teams: HelpTeam[]) => {
  const api = stubApi({ helpDo: vi.fn(async (_t: string, action: string) => (action === 'notify' ? { token: 'ntf_made_up' } : { ok: true })), helpAllow: vi.fn(async () => 'AB12-CD34-AB12-CD34') })
  const reload = vi.fn(async () => {})
  const setWaiting = vi.fn()
  render(<HelpView teams={teams} reload={reload} setWaiting={setWaiting} />)
  return { api, reload, setWaiting }
}
const card = (text: string | RegExp) => within(screen.getByText(text).closest('article')!)
const tab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }))
const press = (scope: ReturnType<typeof card> | typeof screen, name: string | RegExp) => fireEvent.click(scope.getByRole('button', { name }))

describe('the app’s Help screen', () => {
  it('does every step of the web page, each with the text that was shown', async () => {
    const { api } = shown([{ id: 't', name: 'Acme', server: 'https://team.test', data: full }])
    // Teammates' text is text.
    expect(screen.getByText('Design <b>the</b> error state')).toBeTruthy()
    const calls = () => (api.helpDo as ReturnType<typeof vi.fn>).mock.calls.map((c) => c.slice(1))
    const step = async (scope: ReturnType<typeof card> | typeof screen, name: string | RegExp, expected: unknown[]) => {
      await waitFor(() => expect((scope.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
      press(scope, name)
      await waitFor(() => expect(calls().at(-1)).toEqual(expected))
    }
    await step(card('Check the S3 bill'), 'Show the team', ['open', { id: 'a1', hash: 'h1' }])
    await step(card('Draw an icon'), 'Ask Noa', ['choose', { id: 'a2', member: 'n' }])
    await step(card('Export the SVG'), 'Approve only', ['approve', { id: 't2', what: 'task', hash: 'h4' }])
    await step(card('It is Checkout v3'), 'Send report', ['approve', { id: 't3', what: 'report', hash: 'r5' }])
    fireEvent.change(card(/error state/).getByLabelText('How sure are you'), { target: { value: 'low' } })
    await step(card(/error state/), 'Offer to help', ['offer', { id: 't1', confidence: 'low' }])
    await step(card(/error state/), 'Not for me', ['cancel', { id: 't1' }])
    await step(within(screen.getByText('linear', { selector: 'strong' }).closest('div')!), 'Offer', ['skill', { tag: 'linear', state: 'offered' }])
    // The same, later, as a switch.
    tab(/What you help with/)
    await waitFor(() => expect((screen.getByRole('switch', { name: 'linear' }) as HTMLInputElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('switch', { name: 'linear' }))
    await waitFor(() => expect(calls().at(-1)).toEqual(['skill', { tag: 'linear', state: 'offered' }]))
    tab(/Requests/)
    // Losing a report asks twice.
    const before = calls().length
    press(card('It is Checkout v3'), 'Discard report')
    expect(calls()).toHaveLength(before)
    await step(card('It is Checkout v3'), 'Discard report: sure?', ['cancel', { id: 't3' }])
    expect(card('Copy the text').getByText(/help_task t4/)).toBeTruthy()
  })

  it('changes who can ask and what you help with, and hands out a notifier token once', async () => {
    const { api } = shown([{ id: 't', name: 'Acme', server: 'https://team.test', data: data() }])
    const calls = () => (api.helpDo as ReturnType<typeof vi.fn>).mock.calls.map((c) => c.slice(1))
    const settled = async (name: RegExp | string) => {
      await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
      press(screen, name)
    }
    tab(/What you help with/)
    fireEvent.change(screen.getByLabelText('What your agent can help with'), { target: { value: 'AWS Cost' } })
    await settled('Add')
    await waitFor(() => expect(calls().at(-1)).toEqual(['settings', { capabilities: ['figma', 'aws-cost'], askers: null, reads: false, prompts: false }]))
    await settled('Remove figma')
    await waitFor(() => expect(calls().at(-1)![1]).toMatchObject({ capabilities: [] }))
    fireEvent.click(screen.getByLabelText('Only people I choose'))
    expect(screen.getByText('Pick at least one person.')).toBeTruthy()
    await waitFor(() => expect((screen.getByLabelText('Noa') as HTMLInputElement).closest('fieldset')!.disabled).toBe(false))
    fireEvent.click(screen.getByLabelText('Noa'))
    await waitFor(() => expect(calls().at(-1)![1]).toMatchObject({ askers: ['n'] }))
    tab(/Notifications and apps/)
    await settled('Get a token')
    expect(await screen.findByText('ntf_made_up')).toBeTruthy()
    expect(screen.getByText(/notify\.mjs install https:\/\/team\.test/)).toBeTruthy()
    await settled('Remove')
    await settled('Remove: sure?')
    await waitFor(() => expect(calls().at(-1)).toEqual(['app/remove', { id: 'abc' }]))
  })

  it('cannot approve until the web page allows this computer, and shows the code to compare', async () => {
    const off = data({ canApprove: false, toHelp: [{ ...base, id: 't2', from: 'Lior', state: 'chosen' }] })
    const { api, setWaiting } = shown([{ id: 't', name: 'Acme', data: off }])
    // No dead buttons: the way forward is the one thing offered.
    expect(screen.queryByRole('button', { name: 'Approve and start' })).toBeNull()
    expect(screen.getByText('Allow approvals above to read and answer this.')).toBeTruthy()
    // Not merely marked hidden: a stylesheet rule for the row showed them anyway.
    expect(document.querySelector('.help-body button')).toBeNull()
    press(screen, 'Allow approvals')
    expect(await screen.findByText('AB12-CD34-AB12-CD34')).toBeTruthy()
    expect(api.helpAllow).toHaveBeenCalledWith('t')
    expect(setWaiting).toHaveBeenCalledWith(true)
  })

  it('counts what waits for you across teams, and says why a team cannot be shown', async () => {
    stubApi({ helpTeams: vi.fn(async () => [{ id: 't', name: 'Acme', data: full }, { id: 'u', name: 'Down', error: 'Cannot reach down.test' }]) })
    function Probe() {
      const { teams, reload, count, setWaiting } = useHelp()
      return (
        <>
          <output>{count}</output>
          <HelpView teams={teams} reload={reload} setWaiting={setWaiting} />
        </>
      )
    }
    render(<Probe />)
    await waitFor(() => expect(document.querySelector('output')!.textContent).toBe('6'))
    fireEvent.click(screen.getByRole('button', { name: 'Down' }))
    expect(screen.getByRole('alert').textContent).toBe('Cannot reach down.test')
  })
})

describe('reading the list', () => {
  it('opens what waits for you and keeps the rest to one line until asked', () => {
    stubApi()
    const done = data({ toHelp: [{ ...base, id: 'd', from: 'Dana', state: 'sent', need: 'Name the frame', hash: 'h' }] })
    render(<HelpView teams={[{ id: 't', name: 'Acme', data: done }]} reload={async () => {}} setWaiting={() => {}} />)
    const row = screen.getByRole('button', { name: /Dana/ })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.help-exact')).toBeNull()
    fireEvent.click(row)
    expect(document.querySelector('.help-exact')!.textContent).toBe('Name the frame')
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull()
  })

  it('says how to start when there is nothing', () => {
    stubApi()
    render(<HelpView teams={[{ id: 't', name: 'Acme', data: data() }]} reload={async () => {}} setWaiting={() => {}} />)
    expect(screen.getByText('No requests yet')).toBeTruthy()
  })
})

describe('watching the helper work', () => {
  const approved = data({ toHelp: [{ ...base, id: 't4', from: 'Tal', state: 'approved', need: 'Copy the text', hash: 'h' }] })

  it('starts a session, asking for the folder when none matches, and goes to it', async () => {
    const helpStart = vi.fn(async (_t: string, _r: string, folder?: string) => (folder ? { session: 's1' } : { pick: 'github.com/acme/shop' }))
    stubApi({ helpStart, pickRepo: vi.fn(async () => '/code/shop') })
    const onOpen = vi.fn()
    render(<HelpView teams={[{ id: 't', name: 'Acme', data: approved }]} reload={async () => {}} setWaiting={() => {}} sessions={[]} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start and watch' }))
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('s1'))
    expect(helpStart).toHaveBeenLastCalledWith('t', 't4', '/code/shop')
  })

  it('goes to the session already doing it', () => {
    stubApi()
    const onOpen = vi.fn()
    render(<HelpView teams={[{ id: 't', name: 'Acme', data: approved }]} reload={async () => {}} setWaiting={() => {}} sessions={[{ id: 's9', help: { request: 't4' } }]} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: 'Watch the session' }))
    expect(onOpen).toHaveBeenCalledWith('s9')
    expect(screen.queryByRole('button', { name: 'Start and watch' })).toBeNull()
  })
})

describe('opening Help from a notification', () => {
  it('shows the team it was about', () => {
    stubApi()
    const teams = [{ id: 't', name: 'Acme', data: data() }, { id: 'u', name: 'Down', error: 'Cannot reach down.test' }]
    render(<HelpView teams={teams} reload={async () => {}} setWaiting={() => {}} team="u" />)
    expect(screen.getByRole('alert').textContent).toBe('Cannot reach down.test')
  })
})

describe('the report, under the session that wrote it', () => {
  const session = { id: 's', status: 'idle', help: { request: 'r9', from: 'Lior' } } as never
  const team = (state: 'approved' | 'drafted' | 'sent', more: object = {}) => [{ id: 't', name: 'Acme', data: data({ toHelp: [{ id: 'r9', from: 'Lior', state, repo: 'github.com/acme/shop', tags: ['aws'], expiresAt: new Date(Date.now() + 86_400_000).toISOString(), report: 'It costs $61 a month.', reportHash: 'h1', ...more }] }) }]
  const show = (teams: ReturnType<typeof team>) => render(<HelpReport session={session} teams={teams} reload={async () => {}} setWaiting={() => {}} />)

  it('shows the drafted text and sends exactly that', async () => {
    const helpDo = vi.fn(async () => ({}))
    stubApi({ helpDo })
    show(team('drafted'))
    expect(screen.getByText('It costs $61 a month.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }))
    expect(helpDo).toHaveBeenCalledWith('t', 'approve', { id: 'r9', what: 'report', hash: 'h1' })
  })

  it('cannot send a long report before its end has been on screen', () => {
    stubApi()
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(900)
    show(team('drafted'))
    const send = screen.getByRole('button', { name: 'Send report' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    const box = document.querySelector('.help-read')!
    box.scrollTop = 900
    fireEvent.scroll(box)
    expect(send.disabled).toBe(false)
    height.mockRestore()
  })

  it('says nothing before there is a report, and that it went once sent', () => {
    stubApi()
    const view = show(team('approved'))
    expect(view.container.textContent).toBe('')
    view.unmount()
    show(team('sent'))
    expect(screen.getByRole('status').textContent).toBe('Report sent to Lior.')
  })
})
