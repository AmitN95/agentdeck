// @vitest-environment jsdom
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { stubApi } from './test/dom'
import { DEFAULT_SETTINGS } from '../../shared/types'
vi.hoisted(() => void ((window as any).api = { platform: 'darwin' }))

const { TeamDialog } = await import('./TeamDialog'); const { AskReview } = await import('./AskReview'); const { ProjectPicker } = await import('./ProjectPicker')
const { TicketBrowser } = await import('./TicketBrowser'); const { SearchBox, SearchResults } = await import('./Search'); const { HelpView, useHelp } = await import('./Help'); const { ConnectAgent } = await import('./ConnectAgent') as any
const { KnowledgeSection } = await import('./Knowledge') as any; const { SettingsDialog } = await import('./SettingsDialog'); const { NextStep } = await import('./Branch')
const { Copy } = await import('./Copy'); const { SetupCheck } = await import('./Setup'); const { Queue } = await import('./Queue'); const { ToolsPanel } = await import('./Tools')
const tv = { user: 'A', teams: [{ id: 't1', name: 'Acme', ok: true, pending: 0, backend: 'selfhosted', user: 'A' }] }
it('a stray click outside keeps a one-time invite code', async () => {
  stubApi({ teams: vi.fn(async () => tv), teamInfo: vi.fn(async () => ({ ok: true, role: 'admin', name: 'A', team: 'Acme' })), members: vi.fn(async () => []), repoRules: vi.fn(async () => []), mcpEndpoint: vi.fn(async () => null), inviteMember: vi.fn(async () => 'CODE-123') })
  const onClose = vi.fn(); render(<TeamDialog onClose={onClose} initial={{ name: 'team', id: 't1', section: 'people' } as any} />)
  await userEvent.type(await screen.findByLabelText('Their name'), 'Lee'); await userEvent.click(screen.getByRole('button', { name: 'Create invite' })); await act(async () => {})
  expect(document.body.innerHTML).toContain('CODE-123')
  fireEvent.click(document.querySelector('.modal-bg')!); expect(onClose).not.toHaveBeenCalled()
})
it('a double click asks a teammate once', async () => {
  const api = stubApi({ teammates: vi.fn(async () => [{ id: 'l', name: 'Lee' }]), askReview: vi.fn(() => new Promise(() => {})) })
  render(<AskReview session={{ id: 's', teamId: 't', pr: 'https://github.com/a/b/pull/1' } as any} />)
  await userEvent.click(screen.getByRole('button', { name: /Ask for review/ })); await userEvent.dblClick(await screen.findByRole('button', { name: /Lee/ }))
  expect(api.askReview).toHaveBeenCalledTimes(1)
})
it('Enter in Remote address does not submit the form around it', async () => {
  stubApi(); const submit = vi.fn((e: any) => e.preventDefault())
  render(<form onSubmit={submit}><ProjectPicker id="p" value="/a" projects={[{ path: '/a', name: 'a', key: 'k', published: false }] as any} onChange={() => {}} onProjects={() => {}} /><button>Create</button></form>)
  await userEvent.click(screen.getByRole('button', { name: /Publish/ })); await userEvent.type(screen.getByLabelText('Remote address'), 'git@x:y/z.git{Enter}')
  expect(submit).not.toHaveBeenCalled()
})
const T = (identifier: string) => ({ id: identifier, identifier, title: 'Crash', url: 'u', state: 'To do', stateType: 'unstarted', team: 'a', project: 'a/b', assignee: '', mine: true, createdAt: '2026-01-01', updatedAt: new Date().toISOString(), priority: 0, description: 'words here' })
it('Escape closes the tickets after a click on plain text', async () => {
  stubApi({ githubIssues: vi.fn(async () => ({ issues: [T('a/b#7')], more: false })) }); const onClose = vi.fn()
  render(<TicketBrowser sources={['github']} sessions={[]} onStart={vi.fn()} onOpenSession={vi.fn()} onClose={onClose} onConnect={vi.fn()} />)
  await screen.findAllByText('Crash'); await userEvent.click(screen.getByRole('heading', { name: 'Tickets' })); await userEvent.keyboard('{Escape}')
  expect(onClose).toHaveBeenCalled()
})
it('Enter on a ticked ticket box does not start the highlighted ticket', async () => {
  stubApi({ githubIssues: vi.fn(async () => ({ issues: [T('a/b#7'), T('a/b#8')], more: false })) }); const onStart = vi.fn()
  render(<TicketBrowser sources={['github']} sessions={[]} onStart={onStart} onOpenSession={vi.fn()} onClose={vi.fn()} onConnect={vi.fn()} />)
  const box = await screen.findByRole('checkbox', { name: 'Select a/b#8' }); await userEvent.click(box); await userEvent.keyboard('{Enter}')
  expect(onStart).not.toHaveBeenCalled()
})
it('Cmd+K leaves an open dialog alone', async () => {
  stubApi(); Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
  render(<><SearchBox query="" onQuery={() => {}} /><div className="modal-bg"><input aria-label="inside" /></div></>); screen.getByLabelText('inside').focus()
  fireEvent.keyDown(window, { key: 'k', metaKey: true, ctrlKey: true }); expect(document.activeElement).toBe(screen.getByLabelText('inside'))
})
it('a failed conversation search stops saying Searching', async () => {
  stubApi({ searchSessions: vi.fn(async () => { throw new Error('x') }) }); render(<SearchResults query="abc" sessions={[]} activeId={null} onOpen={() => {}} />)
  await act(async () => { await new Promise((r) => setTimeout(r, 400)) }); expect(document.body.textContent).not.toMatch(/Searching/)
})
it('a second notification for the same team shows that team', async () => {
  stubApi(); const mk = (id: string) => ({ id, name: `Team ${id}`, error: `err ${id}` }) as any; const p = { teams: [mk('a'), mk('b')], reload: async () => {}, setWaiting: () => {} }
  const v = render(<HelpView {...p} team="b" asked={1} />); expect(document.body.textContent).toContain('err b')
  const c = document.querySelector('select'); if (c) fireEvent.change(c, { target: { value: 'a' } }); else await userEvent.click(screen.getByRole('button', { name: /Team a/ }))
  expect(document.body.textContent).toContain('err a'); v.rerender(<HelpView {...p} team="b" asked={2} />); expect(document.body.textContent).toContain('err b')
})
it('a late vault search does not show after clearing', async () => {
  let ok: any; stubApi({ knowledgeStatus: vi.fn(async () => ({ enabled: true, notes: 1, projects: 1 })), knowledgeReview: vi.fn(async () => []), knowledgeSearch: vi.fn(() => new Promise((r) => (ok = r))) })
  render(<KnowledgeSection settings={{ ...DEFAULT_SETTINGS, knowledgeDir: '/v' }} set={() => {}} />); await act(async () => {})
  const box = screen.getByRole('searchbox'); fireEvent.change(box, { target: { value: 'q' } }); await waitFor(() => expect(ok).toBeTruthy()); fireEvent.change(box, { target: { value: '' } })
  const before = document.body.textContent; await act(async () => ok([])); expect(document.body.textContent).toBe(before)
})
it('a phone test that fails says so', async () => {
  stubApi({ settings: vi.fn(async () => ({ settings: DEFAULT_SETTINGS, login: {} })), linearStatus: vi.fn(async () => ({})), onUpdate: () => () => {}, updateStatus: vi.fn(async () => ({})), testPhonePing: vi.fn(async () => { throw new Error('off') }) })
  render(<SettingsDialog settings={{ ...DEFAULT_SETTINGS, phonePingUrl: 'https://ntfy.sh/x' }} initialTab={'notifications' as any} onClose={() => {}} />)
  fireEvent.click(screen.getByRole('tab', { name: 'Notifications' })); await userEvent.click(screen.getByRole('button', { name: 'Send a test' })); await act(async () => {})
  expect(document.body.textContent).not.toContain('Sending…')
})
it('an error is shown without Electron words', async () => {
  const said = vi.fn(); stubApi({ runNext: vi.fn(async () => { throw new Error("Error invoking remote method 'sessions:runNext': Error: The agent is busy.") }) })
  render(<NextStep session={{ id: 's', branchState: { next: { kind: 'review', label: 'Fix', hint: 'h', prompt: 'p' } } } as any} onError={said} />); await userEvent.click(screen.getByRole('button')); expect(said).toHaveBeenCalledWith('The agent is busy.')
})
it('a double click mints one agent token', async () => {
  const api = stubApi({ mcpEndpoint: vi.fn(async () => ({ url: 'https://x.example/mcp', token: 'mine' })), agentToken: vi.fn(() => new Promise(() => {})) })
  render(<ConnectAgent teamId="t" />); await act(async () => {}); const b = screen.getAllByRole('button')[0]; await userEvent.dblClick(b); expect(api.agentToken).toHaveBeenCalledTimes(1)
})
it('opens on the team that was asked for, never on another one', async () => {
  stubApi({ teams: vi.fn(async () => tv) })
  render(<TeamDialog onClose={vi.fn()} initial={{ name: 'team', id: 'gone', section: 'now' } as any} />)
  expect(await screen.findByText('This team is not on this computer')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: 'Acme' })).toBeNull()
})
it('says why the teams cannot be read, and can be closed', async () => {
  stubApi({ teams: vi.fn(async () => { throw new Error('the file is damaged') }) })
  const onClose = vi.fn(); render(<TeamDialog onClose={onClose} />)
  expect((await screen.findByRole('alert')).textContent).toContain('the file is damaged')
  await userEvent.click(screen.getByRole('button', { name: 'Close' })); expect(onClose).toHaveBeenCalled()
})
it('a click outside keeps a pasted invite code, and Escape asks', async () => {
  stubApi({ teams: vi.fn(async () => ({ user: 'A', teams: [] })) })
  const onClose = vi.fn(); render(<TeamDialog onClose={onClose} initial={{ name: 'join' } as any} />)
  await userEvent.type(await screen.findByLabelText('Invite code'), 'adk1_x')
  fireEvent.click(document.querySelector('.modal-bg')!); expect(onClose).not.toHaveBeenCalled()
  await userEvent.keyboard('{Escape}'); await userEvent.click(await screen.findByRole('button', { name: 'Keep editing' }))
  expect((screen.getByLabelText('Invite code') as HTMLTextAreaElement).value).toBe('adk1_x')
  // Close is in the form's own row of buttons.
  await userEvent.click(within(screen.getByRole('button', { name: 'Join' }).closest('.row') as HTMLElement).getByRole('button', { name: 'Close' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Discard' })); expect(onClose).toHaveBeenCalled()
})
it('an unreachable team says so instead of saying that nobody works', async () => {
  stubApi({ teams: vi.fn(async () => ({ user: 'A', teams: [{ ...tv.teams[0], ok: false, error: 'no answer' }] })), teamInfo: vi.fn(async () => null), teamPresence: vi.fn(async () => []), reviewAsks: vi.fn(async () => []) })
  render(<TeamDialog onClose={vi.fn()} initial={{ name: 'team', id: 't1', section: 'now' } as any} />)
  expect(await screen.findByText(/Cannot check who is working/)).toBeTruthy()
  expect(screen.getByText(/Inviting, members and sharing rules are here again once it is back/)).toBeTruthy()
  expect(screen.queryByText(/No teammate has a session running/)).toBeNull()
})
it('a review stays in the list when marking it done fails', async () => {
  const ask = { id: '1', from: 'Dana', repo: 'github.com/a/shop', pr: 'https://x.test/1', title: 'Coupons', teamId: 't1', teamName: 'Acme' }
  stubApi({ teams: vi.fn(async () => tv), teamInfo: vi.fn(async () => ({ ok: true, role: 'member', name: 'A', team: 'Acme' })), teamPresence: vi.fn(async () => []), reviewAsks: vi.fn(async () => [ask]), reviewDone: vi.fn(async () => { throw new Error('server is down') }) })
  render(<TeamDialog onClose={vi.fn()} initial={{ name: 'team', id: 't1', section: 'now' } as any} />)
  await screen.findByText('Coupons'); await userEvent.click(screen.getByRole('button', { name: 'Done' }))
  expect(await screen.findByText('server is down')).toBeTruthy(); expect(screen.getByText('Coupons')).toBeTruthy()
})
it('R1 a server the app set up is updated from the team window; any other one links to the steps', async () => {
  let info: any = { ok: true, role: 'member', name: 'A', team: 'Acme', behind: true, version: '0.17.2', features: ['claims'] }
  let fail = true
  const updateServer = vi.fn(async () => {
    if (fail) throw new Error("Error invoking remote method 'team:updateServer': Error: The server was not updated: no space left")
    return (info = { ...info, behind: false, version: '0.18.0' })
  })
  const api = { teams: vi.fn(async () => tv), teamInfo: vi.fn(async () => info), updateServer, teamPresence: vi.fn(async () => []), reviewAsks: vi.fn(async () => []) }
  stubApi(api)
  const first = render(<TeamDialog onClose={() => {}} initial={{ name: 'team', id: 't1' }} />)
  expect((await screen.findByRole('link', { name: 'update steps' })).getAttribute('href')).toContain('docs/hosting.md#updating-a-server')
  expect(screen.queryByRole('button', { name: 'Update server' })).toBeNull()
  first.unmount()
  info = { ...info, updatable: true }
  render(<TeamDialog onClose={() => {}} initial={{ name: 'team', id: 't1' }} />)
  const button = await screen.findByRole('button', { name: 'Update server' })
  fireEvent.click(button); fireEvent.click(button)
  expect(await screen.findByText('The server was not updated: no space left')).toBeTruthy()
  expect(updateServer).toHaveBeenCalledTimes(1)
  expect(screen.getByText(/older than the app/)).toBeTruthy()
  fail = false
  fireEvent.click(screen.getByRole('button', { name: 'Update server' }))
  await waitFor(() => expect(screen.queryByText(/older than the app/)).toBeNull())
  expect(updateServer).toHaveBeenCalledWith('t1')
})
it('shows what each cloud costs', async () => {
  stubApi({ teams: vi.fn(async () => ({ user: 'A', teams: [] })) })
  render(<TeamDialog onClose={vi.fn()} initial={{ name: 'create' } as any} />)
  expect(await screen.findByText(/Cloud SQL.*About \$10 a month/)).toBeTruthy(); expect(screen.getByText(/CloudFront.*About \$60 a month/)).toBeTruthy()
})
it('Help says a server is out of reach, not that approvals are off', async () => {
  const reload = vi.fn(async () => {}); stubApi()
  const v = render(<HelpView teams={[]} reload={reload} setWaiting={() => {}} offline={[{ id: 't', name: 'Acme' }]} />)
  expect(screen.getByText('Cannot reach Acme')).toBeTruthy(); expect(document.body.textContent).not.toContain('up to date')
  await userEvent.click(screen.getByRole('button', { name: 'Try again' })); expect(reload).toHaveBeenCalled()
  v.rerender(<HelpView teams={[{ id: 't', name: 'Acme', error: 'fetch failed' } as any]} reload={reload} setWaiting={() => {}} offline={[{ id: 't', name: 'Acme' }]} />)
  expect(document.body.textContent).toContain('Cannot reach Acme'); expect(document.body.textContent).not.toContain('Approvals are off')
  v.rerender(<HelpView teams={[]} reload={reload} setWaiting={() => {}} failed />)
  expect(screen.getByRole('alert').textContent).toBe('The requests could not be read.')
})
it('an older list of requests never replaces a newer one', async () => {
  const give: any[] = []; stubApi({ helpTeams: vi.fn(() => new Promise((ok) => give.push(ok))) })
  const Host = () => { const h = useHelp(); return <button onClick={() => void h.reload()}>{h.teams.map((t) => t.name).join()}</button> }
  render(<Host />); await waitFor(() => expect(give.length).toBe(1)); await userEvent.click(screen.getByRole('button')); expect(give.length).toBe(2)
  await act(async () => give[1]([{ id: 'n', name: 'new' }])); await act(async () => give[0]([{ id: 'o', name: 'old' }]))
  expect(screen.getByRole('button').textContent).toBe('new')
})
it('Copy says Copied only for the text it copied', async () => {
  stubApi(); Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true })
  const v = render(<Copy text="one" />); await userEvent.click(screen.getByRole('button')); await act(async () => {})
  expect(screen.getByRole('button').textContent).toContain('Copied')
  v.rerender(<Copy text="two" />); expect(screen.getByRole('button').textContent).not.toContain('Copied')
})
it('the first screen says when the tools cannot be checked', async () => {
  stubApi({ environment: vi.fn(async () => { throw new Error('no shell') }) }); render(<SetupCheck />)
  expect((await screen.findByRole('alert')).textContent).toBe('Your tools could not be checked: no shell'); expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy()
})
it('a failed vault sync gives its reason', async () => {
  stubApi({ knowledgeStatus: vi.fn(async () => ({ enabled: true, notes: 1, projects: 1 })), knowledgeReview: vi.fn(async () => []), knowledgeSync: vi.fn(async () => { throw new Error('disk is full') }) })
  render(<KnowledgeSection settings={{ ...DEFAULT_SETTINGS, knowledgeDir: '/v' }} set={() => {}} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Sync now' })); expect(await screen.findByText('disk is full')).toBeTruthy()
})
it('a refused queue action gives its reason, and a task you wrote is removed only after asking', async () => {
  const api = stubApi({ settings: vi.fn(async () => ({ settings: {} })), queuePause: vi.fn(async () => { throw new Error('disk is full') }), queue: vi.fn(async () => ({ tasks: [{ id: 'a', title: 'Task a', prompt: 'long text', status: 'queued', repo: '/r' }], paused: false, spentTokens: 0 })) })
  render(<Queue sessions={[]} onOpen={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Pause' })); expect(await screen.findByText('disk is full')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Remove Task a' })); expect(api.queueRemove).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Delete' })); await waitFor(() => expect(api.queueRemove).toHaveBeenCalledWith('a'))
})
it('a claim that cannot be released says why', async () => {
  stubApi({ githubIssues: vi.fn(async () => ({ issues: [T('a/b#7')], more: false })), ticketHolders: vi.fn(async () => [{ ticket: 'a/b#7', user: 'Dana', releaseIn: 't1' }]), releaseTicket: vi.fn(async () => { throw new Error('server is down') }) })
  render(<TicketBrowser sources={['github']} sessions={[]} onStart={vi.fn()} onOpenSession={vi.fn()} onClose={vi.fn()} onConnect={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Release claim' })); expect(await screen.findByText('server is down')).toBeTruthy()
})
it('a search that finds nothing names what was searched', async () => {
  stubApi({ searchSessions: vi.fn(async () => []) }); render(<SearchResults query="abc" sessions={[]} activeId={null} onOpen={() => {}} />)
  expect(await screen.findByText('No conversation contains “abc”.')).toBeTruthy()
})
it('a clone that ends after you chose another project leaves your choice', async () => {
  let ok: any; const onChange = vi.fn(); const projects = [{ path: '/a', name: 'a', key: 'k', published: true }, { path: '/z', name: 'z', key: 'z', published: true }] as any
  stubApi({ githubStatus: vi.fn(async () => ({ state: 'ready' })), githubRepos: vi.fn(async () => [{ name: 'x/new' }]), githubClone: vi.fn(() => new Promise((r) => (ok = r))) })
  const p = { id: 'p', projects, onChange, onProjects: () => {} }; const v = render(<ProjectPicker {...p} value="/a" />)
  await userEvent.click(screen.getByRole('button', { name: 'Clone…' })); await userEvent.click(await screen.findByRole('button', { name: 'x/new' }))
  v.rerender(<ProjectPicker {...p} value="/z" />); await act(async () => ok('/new')); expect(onChange).not.toHaveBeenCalled()
})
it('one click on Use it accepts a suggested tool once', async () => {
  const s = { id: 's', pattern: 'sequence', repoKey: 'k', repoName: 'r', title: 'Run `x`', occurrences: 1, saving: { tokens: 0, minutes: 0 }, why: 'w', sessions: 1, evidence: [], draft: { type: 'command', name: 'go', content: 'x', description: 'd' } }
  const api = stubApi({ tools: vi.fn(async () => ({ scannedAt: 1, suggestions: [s], accepted: [], usage: [] })), reviewList: vi.fn(async () => ({ suggested: [], approved: [], history: [], tally: [] })), acceptTool: vi.fn(() => new Promise(() => {})) })
  render(<ToolsPanel tab={'ideas' as any} />); await userEvent.dblClick(await screen.findByRole('button', { name: 'Use it' })); expect(api.acceptTool).toHaveBeenCalledTimes(1)
})
