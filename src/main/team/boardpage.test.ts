// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The board's own page and script (server/web), run as a browser runs them. A top-level function or variable named after
// one of the browser's (`history`, say) would break here as it does there.
const web = (file: string): string => readFileSync(join(process.cwd(), 'server', 'web', file), 'utf8')

const now = new Date().toISOString()
const ticket = (over: Record<string, unknown>) => ({ ticket: 'ENG-1', repo: 'github.com/acme/app', column: 'working', holder: null, sessions: [], pr: null, lastAt: now, ...over })
const BOARD = {
  you: 'Dana',
  team: 'Acme',
  days: 30,
  tickets: [
    ticket({ ticket: 'ENG-1', column: 'working', holder: { user: 'Dana', mine: true }, sessions: [{ user: 'Dana', agent: 'claude', status: 'running' }], myTokens: 1500 }),
    ticket({ ticket: 'ENG-2', column: 'waiting', sessions: [{ user: 'Omer', agent: 'codex', status: 'waiting' }] }),
    ticket({ ticket: 'ENG-3', column: 'review', repo: 'github.com/acme/site', pr: { number: 7, state: 'open', checks: 'fail' } }),
    ticket({ ticket: 'ENG-4', column: 'merged', repo: 'gitlab.com/acme/site', pr: { number: 8, state: 'merged', checks: 'pass' } })
  ],
  totals: { minTickets: 5, minPeople: 3, repos: [{ name: 'github.com/acme/app', tickets: 9, tokens: 2_000_000 }], models: [{ name: 'opus', tickets: 5, tokens: 900 }] }
}

let server: { board: unknown; events: unknown[]; fail: Record<string, number | 'offline'>; more: Record<string, unknown> }
let sent: { path: string; method: string; body?: Record<string, unknown> }[]
let asked: string[]
let timers: (() => void)[]

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T
const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
const cards = (): string[] => all('.card').map((c) => c.dataset.ticket!)
const card = (id: string): HTMLButtonElement => document.querySelector<HTMLButtonElement>(`[data-ticket="${id}"]`)!
const press = (selector: string): void => document.querySelector<HTMLButtonElement>(selector)!.click()
const type = (id: string, value: string): void => {
  $<HTMLInputElement>(id).value = value
  $(id).dispatchEvent(new Event('input'))
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}
const tick = async (): Promise<void> => {
  timers.at(-1)!()
  await settle()
}

async function open(hash = '#code=adl_once'): Promise<void> {
  history.replaceState(null, '', `/board${hash}`)
  new Function(web('board.js'))()
  await settle()
}

// One document for the whole file, so listeners added to it by a script must be taken off between tests.
let listeners: [string, EventListenerOrEventListenerObject][] = []

beforeEach(() => {
  document.body.innerHTML = web('board.html').split('<body>')[1].split('<script')[0]
  sessionStorage.clear()
  localStorage.clear()
  server = { board: structuredClone(BOARD), events: [], fail: {}, more: {} }
  sent = []
  asked = []
  timers = []
  const add = document.addEventListener.bind(document)
  vi.spyOn(document, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject) => {
    listeners.push([type, listener])
    add(type, listener)
  })
  vi.stubGlobal('setInterval', (fn: () => void) => timers.push(fn))
  vi.stubGlobal('clearInterval', () => undefined)
  vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/[\\"]/g, '\\$&') })
  vi.stubGlobal('fetch', async (path: string, init: { method?: string; headers: { authorization?: string }; body?: string }) => {
    asked.push(`${path} ${init.headers.authorization}`)
    sent.push({ path, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) })
    const key = path.split('?')[0]
    const failure = server.fail[key]
    if (failure === 'offline') throw new Error('Failed to fetch')
    if (failure) return { ok: false, status: failure, json: async () => ({ error: 'no' }) }
    const answers: Record<string, unknown> = { 'v1/board/session': { token: 'adb_session' }, 'v1/board': server.board, 'v1/events': { events: structuredClone(server.events) }, ...server.more }
    // A second page of lessons is empty.
    return { ok: true, status: 200, json: async () => (/after=./.test(path) ? [] : answers[key]) }
  })
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})

afterEach(() => {
  for (const [type, listener] of listeners) document.removeEventListener(type, listener)
  listeners = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('signing in', () => {
  it('keeps a sign-in of its own for each team on the same host', async () => {
    sessionStorage.setItem('board', 'adb_first')
    history.replaceState(null, '', '/t/mobile/board')
    new Function(web('board.js'))()
    await settle()
    // Nothing of the first team's is sent to this one, or lost.
    expect(asked.join(' ')).not.toContain('adb_first')
    expect(sessionStorage.getItem('board')).toBe('adb_first')
    history.replaceState(null, '', '/t/mobile/board#code=adl_once')
    new Function(web('board.js'))()
    await settle()
    expect(sessionStorage.getItem('mobile:board')).toBe('adb_session')
    expect(sessionStorage.getItem('board')).toBe('adb_first')
  })

  it('uses the one-time code from the app and removes it from the address', async () => {
    await open()
    expect(asked).toEqual(['v1/board/session Bearer adl_once', 'v1/board Bearer adb_session'])
    expect(location.hash).toBe('')
    expect($('signin').hidden).toBe(true)
    expect($('app').hidden).toBe(false)
    expect($('team').textContent).toBe('Acme')
    expect($('who').textContent).toBe('Dana')
  })

  it('asks for an invite code or token, and accepts either', async () => {
    server.fail['v1/web/session'] = 401
    await open('')
    expect($('signin').hidden).toBe(false)
    expect(asked).toEqual([])
    type('code', `agentdeck://join?code=adk1_${btoa(JSON.stringify({ t: 'member-token' }))}`)
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect(asked.slice(0, 2)).toEqual(['v1/web/session undefined', 'v1/board/session Bearer member-token'])
    expect($<HTMLInputElement>('code').value).toBe('')
    expect(cards()).toHaveLength(4)
    press('#out')
    expect(sessionStorage.getItem('board')).toBeNull()
    expect($('app').hidden).toBe(true)
  })

  it('says when a token is refused, or the server cannot be reached', async () => {
    await open('')
    for (const [failure, said] of [[401, 'That code or token was not accepted.'], ['offline', 'Failed to fetch']] as const) {
      server.fail['v1/web/session'] = failure
      server.fail['v1/board/session'] = failure
      type('code', 'wrong')
      $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
      await settle()
      expect($('signin-error').textContent).toBe(said)
    }
  })

  it('says to open the board again when a link has expired', async () => {
    server.fail['v1/board/session'] = 401
    await open()
    expect($('signin-error').textContent).toContain('open the board from AgentDeck')
  })

  it('keeps the session when a reload finds the server down, and recovers', async () => {
    sessionStorage.setItem('board', 'adb_session')
    server.fail['v1/board'] = 'offline'
    await open('')
    expect(sessionStorage.getItem('board')).toBe('adb_session')
    expect($('app').hidden).toBe(false)
    expect($('live').textContent).toBe('Not updating')
    delete server.fail['v1/board']
    await tick()
    expect($('live').textContent).toBe('Live')
    expect($('error').hidden).toBe(true)
    expect(cards()).toHaveLength(4)
  })

  it('signs out when the server no longer accepts the session', async () => {
    await open()
    server.fail['v1/board'] = 401
    await tick()
    expect($('app').hidden).toBe(true)
    expect(sessionStorage.getItem('board')).toBeNull()
  })
})

describe('the board', () => {
  beforeEach(() => open())

  it('puts each ticket in its column and counts them', () => {
    expect(all('.column h2').map((h) => h.textContent)).toEqual(['Needs a person1', 'Working1', 'In review1', 'Merged1'])
    expect(all('.tile').map((t) => t.querySelector('b')!.textContent)).toEqual(['1', '1', '1', '1'])
    expect($('subtitle').textContent).toBe('4 tickets in the last 30 days · 2 people working now')
    expect(card('ENG-1').textContent).toContain('claude · working')
    expect(card('ENG-1').textContent).toContain('2k yours')
    expect(card('ENG-2').textContent).toContain('codex · waiting')
    expect(card('ENG-3').textContent).toContain('#7 · checks failing')
    expect(card('ENG-4').textContent).toContain('#8 · merged')
  })

  it('writes what the server sends as text, never as markup', async () => {
    server.board = { ...structuredClone(BOARD), team: '<b>x</b>', tickets: [ticket({ ticket: '<img src=x onerror=alert(1)>', sessions: [{ user: '<script>x</script>', agent: '<i>', status: 'running' }] })] }
    await tick()
    expect(all('img').every((i) => i.getAttribute('src') === 'mark.svg')).toBe(true)
    expect(all('script, i:not([style]), #team b')).toEqual([])
    expect(card('<img src=x onerror=alert(1)>').textContent).toContain('<script>x</script>')
  })

  it('searches by ticket, repository or person, and "/" goes to the search', () => {
    type('search', 'omer')
    expect(cards()).toEqual(['ENG-2'])
    type('search', 'acme/site')
    expect(cards()).toEqual(['ENG-3', 'ENG-4'])
    const slash = new KeyboardEvent('keydown', { key: '/', cancelable: true })
    document.dispatchEvent(slash)
    expect(document.activeElement).toBe($('search'))
    expect(slash.defaultPrevented).toBe(true)
  })

  it('filters to one repository and to your own tickets, and clears both from an empty result', () => {
    press('[data-repo="github.com/acme/site"]')
    expect(cards()).toEqual(['ENG-3'])
    press('#mine')
    expect($('mine').getAttribute('aria-pressed')).toBe('true')
    expect(cards()).toEqual([])
    expect($('empty').textContent).toContain('No tickets match')
    press('#empty button')
    expect(cards()).toHaveLength(4)
    press('#mine')
    expect(cards()).toEqual(['ENG-1'])
  })

  it('says how to start when there are no tickets at all', async () => {
    server.board = { ...structuredClone(BOARD), tickets: [], totals: { ...BOARD.totals, repos: [], models: [] } }
    await tick()
    expect($('empty').textContent).toContain('No tickets yet')
    expect($('columns').hidden).toBe(true)
    press('[data-view="tokens"]')
    expect($('totals').textContent).toContain('No total is large enough')
  })

  it('shows totals by repository and model, with the rule that protects people', () => {
    press('[data-view="tokens"]')
    expect($('view-board').hidden).toBe(true)
    expect($('title').textContent).toBe('Tokens')
    expect($('rule').textContent).toContain('never per person')
    expect(all('#totals .panel h2').map((h) => h.textContent)).toEqual(['By repository', 'By model'])
    expect($('totals').textContent).toContain('acme/app2.0M9 tickets')
    press('[data-view="board"]')
    expect($('view-board').hidden).toBe(false)
  })

  it('redraws only on a change, and keeps the keyboard where it was', async () => {
    const before = card('ENG-2')
    before.focus()
    await tick()
    expect(card('ENG-2')).toBe(before)
    server.board = { ...structuredClone(BOARD), days: 31 }
    await tick()
    expect(card('ENG-2')).not.toBe(before)
    expect(document.activeElement).toBe(card('ENG-2'))
    const repo = document.querySelector<HTMLElement>('[data-repo="github.com/acme/site"]')!
    repo.focus()
    server.board = { ...structuredClone(BOARD), days: 32 }
    await tick()
    expect(document.activeElement!.getAttribute('data-repo')).toBe('github.com/acme/site')
  })

  it('shortens a GitHub issue to its number on the card, not in its sheet', async () => {
    server.board = { ...structuredClone(BOARD), tickets: [ticket({ ticket: 'acme/app#12' })] }
    await tick()
    expect(card('acme/app#12').querySelector('strong')!.textContent).toBe('#12')
    card('acme/app#12').click()
    expect($('sheet-title').textContent).toBe('acme/app#12')
  })

  it('opens a ticket with its history, newest first, and closes it', async () => {
    const e = (type: string, over: object = {}) => ({ type, user: 'Omer', at: now, ...over })
    server.events = [
      e('ticket.claimed'),
      e('session.started'),
      e('session.status', { status: 'waiting' }),
      e('session.status', { status: 'running' }),
      e('pr.updated', { pr: { number: 7, state: 'open', checks: 'fail' } }),
      e('pr.updated', { pr: { number: 7, state: 'merged', checks: 'none' } }),
      e('session.ended'),
      e('ticket.released'),
      e('something.new')
    ]
    card('ENG-3').click()
    await settle()
    expect($<HTMLDialogElement>('sheet').open).toBe(true)
    expect(asked.at(-1)).toContain('v1/events?limit=1000&ticket=ENG-3')
    expect(all('#events li > span:last-child > span').map((s) => s.textContent)).toEqual([
      'Omer something.new',
      'Omer released the ticket',
      'Omer ended a session',
      'Omer pull request #7 is merged',
      'Omer pull request #7 is open, checks fail',
      'Omer is working',
      'Omer is waiting for a person',
      'Omer started a session',
      'Omer took the ticket'
    ])
    expect(document.querySelector<HTMLAnchorElement>('#sheet-facts a')!.href).toBe('https://github.com/acme/site/pull/7')
    press('#close')
    expect($<HTMLDialogElement>('sheet').open).toBe(false)
  })

  it('links a pull request only on GitHub, and names who holds the ticket', async () => {
    card('ENG-4').click()
    await settle()
    expect(document.querySelector('#sheet-facts a')).toBeNull()
    expect($('events').textContent).toBe('Nothing recorded yet.')
    card('ENG-1').click()
    await settle()
    expect($('sheet-facts').textContent).toContain('You hold this ticket')
  })

  it('says when a history cannot be read', async () => {
    server.fail['v1/events'] = 500
    card('ENG-1').click()
    await settle()
    expect($('events').textContent).toBe('no')
  })

  it('cycles the appearance and remembers it', () => {
    expect($('theme').title).toBe('Appearance: follows your system')
    press('#theme')
    expect(document.documentElement.dataset.theme).toBe('dark')
    press('#theme')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('theme')).toBe('light')
    press('#theme')
    expect($('theme').title).toBe('Appearance: follows your system')
  })
})

it('keeps the stylesheet honest about hidden parts and the preferences it follows', () => {
  const css = web('board.css')
  expect(css).toContain('[hidden] { display: none !important; }')
  for (const q of ['prefers-reduced-motion', 'prefers-reduced-transparency', 'prefers-contrast']) expect(css).toContain(q)
  // The policy the server sends allows no inline style and nothing from elsewhere.
  // Nothing is loaded from elsewhere; the only outside address is a link the person follows.
    expect(web('board.html')).not.toMatch(/style=|<style|src="https?:|<link[^>]+https?:/)
})

describe('the console, signed in with a code', () => {
  const LESSONS = [
    { id: 'a', repo: 'github.com/acme/app', text: 'Run the seed first', author: 'Dana', status: 'suggested', createdAt: now },
    { id: 'b', repo: 'github.com/acme/site', text: '<img src=x onerror=alert(1)>', author: 'Omer', createdAt: now }
  ]
  const MEMBERS = [
    { id: '1', name: 'Dana', role: 'member', revoked: false, neverJoined: true },
    { id: '2', name: 'Omer', role: 'admin', revoked: false },
    { id: '3', name: 'Gone', role: 'member', revoked: true }
  ]
  const button = (within: string, label: string): HTMLButtonElement => all(`${within} button`).find((b) => b.textContent === label) as HTMLButtonElement
  const click = async (b: HTMLElement): Promise<void> => {
    b.click()
    await settle()
  }
  const signIn = async (who: Record<string, unknown>): Promise<void> => {
    server.more = {
      'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' },
      'v1/whoami': who,
      'v1/members': MEMBERS,
      'v1/members/invite': { token: 'inv_new', expiresAt: now },
      'v1/members/revoke': { ok: true },
      'v1/members/role': { ok: true },
      'v1/learnings/decide': { ok: true },
      'v1/session': { ok: true },
      'v1/learnings': LESSONS
    }
    await open('')
    type('code', 'inv_abc')
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    await settle()
  }

  it('shows an admin the lessons to review, and approves the edited text', async () => {
    await signIn({ role: 'admin', owner: true })
    await click(document.querySelector<HTMLElement>('[data-view="lessons"]')!)
    expect($('subtitle').textContent).toBe('1 waiting for review · 1 approved')
    const text = document.querySelector('textarea')!
    text.value = 'Run the seed, then test'
    text.dispatchEvent(new Event('input'))
    await click(button('#lessons', 'Approve'))
    expect(sent.find((x) => x.path === 'v1/learnings/decide')!.body).toEqual({ id: 'a', action: 'approve', text: 'Run the seed, then test' })
    await click(document.querySelector<HTMLElement>('[data-kind="approved"]')!)
    expect($('lessons').textContent).toContain('<img src=x onerror=alert(1)>')
    expect(all('#lessons img')).toEqual([])
    await click(button('#lessons', 'Remove'))
    await click(button('#lessons', 'Remove: sure?'))
    expect(sent.filter((x) => x.path === 'v1/learnings/decide').at(-1)!.body).toEqual({ id: 'b', action: 'reject' })
  })

  it('invites people and asks twice before removing one', async () => {
    await signIn({ role: 'admin', owner: true })
    await click(document.querySelector<HTMLElement>('[data-view="people"]')!)
    expect(all('.member')).toHaveLength(3)
    await click(button('#members', 'New code'))
    const code = /adk1_[\w-]+/.exec($('code-box').querySelector('code')!.textContent!)![0]
    expect(JSON.parse(atob(code.slice(5).replace(/-/g, '+').replace(/_/g, '/')))).toMatchObject({ t: 'inv_new', k: 'selfhosted', n: 'Acme' })
    await click(button('#members', 'Make admin'))
    await click(button('#members', 'Remove'))
    expect(sent.some((x) => x.path === 'v1/members/revoke')).toBe(false)
    await click(button('#members', 'Remove: sure?'))
    expect(sent.find((x) => x.path === 'v1/members/revoke')!.body).toEqual({ id: '1' })
    await click($('out'))
    expect(sent.at(-1)).toMatchObject({ path: 'v1/session', method: 'DELETE' })
    expect(sessionStorage.getItem('refresh')).toBeNull()
    expect($('code-box').textContent).toBe('')
  })

  it('gives a member no member list and no approve button', async () => {
    await signIn({ role: 'member' })
    expect(document.querySelector<HTMLElement>('[data-view="people"]')!.hidden).toBe(true)
    await click(document.querySelector<HTMLElement>('[data-view="lessons"]')!)
    expect($('lessons').textContent).toContain('Run the seed first')
    expect(button('#lessons', 'Approve')).toBeUndefined()
  })
})

describe('the Connect tab', () => {
  const tab = () => document.querySelector<HTMLButtonElement>('[data-view="connect"]')!

  it('is there, except where the host decides who is in the team', async () => {
    await open()
    expect(tab().hidden).toBe(false)
    document.body.innerHTML = web('board.html').split('<body>')[1].split('<script')[0]
    sessionStorage.clear()
    server.board = { ...structuredClone(BOARD), hostMembers: true }
    await open()
    expect(tab().hidden).toBe(true)
  })

  it('is not linked from the sign-in page of a server whose host decides', async () => {
    // @ts-expect-error: the server is plain JavaScript
    const { teamServer } = await import('../../../server/core.mjs')
    const pages = { '/board': { type: 'text/html', text: web('board.html') } }
    const served = async (hostMembers: boolean): Promise<string> => (await (teamServer({ pool: {}, pages, hostMembers }).fetch(new Request('https://team.test/board')) as Promise<Response>)).text()
    expect(await served(false)).toContain('href="connect"')
    expect(await served(true)).not.toContain('href="connect"')
    expect(await served(true)).toContain('data-host-members')
  })

  it('asks for no invite or admin code where the host decides, and a token opens the board', async () => {
    document.body.dataset.hostMembers = ''
    server.fail['v1/web/session'] = 404
    await open('')
    const gate = document.querySelector('#signin')!
    expect(gate.textContent).not.toMatch(/invite|admin code|How to connect/i)
    expect($('code').getAttribute('placeholder')).toBe('Token')
    ;($('code') as HTMLInputElement).value = 'host-token'
    gate.dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect($('app').hidden).toBe(false)
    delete document.body.dataset.hostMembers
  })
})

describe('a host that signs browsers in', () => {
  afterEach(() => delete document.body.dataset.browserSignin)

  it('needs no code: it signs in by itself, stays out after Sign out, and back in with one press', async () => {
    document.body.dataset.browserSignin = ''
    server.more = { 'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' }, 'v1/whoami': { role: 'member' }, 'v1/learnings': [] }
    await open('')
    await settle()
    expect($('app').hidden).toBe(false)
    $('out').click()
    await settle()
    expect($('signin').hidden).toBe(false)
    expect($('code').hidden).toBe(true)
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    await settle()
    expect($('app').hidden).toBe(false)
  })

  it('says where to sign in when the host does not know the browser', async () => {
    document.body.dataset.browserSignin = ''
    server.fail['v1/web/session'] = 401
    await open('')
    await settle()
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    await settle()
    expect($('signin-error').textContent).toContain('in this browser first')
  })
})

describe('the Settings tab', () => {
  const LIMITS = { limits: { lessonsPerMinute: 30, lessonsPerDay: 1000, suggestionsWaiting: 200 }, maximums: { lessonsPerMinute: 1000, lessonsPerDay: 100000, suggestionsWaiting: 5000 }, historyDays: null, hostHistoryDays: null, minHistoryDays: 30 }
  const tab = () => document.querySelector<HTMLButtonElement>('[data-view="settings"]')!
  const field = (name: string) => document.querySelector<HTMLInputElement>(`#limits [name="${name}"]`)!
  const enter = (name: string, value: string): void => {
    field(name).value = value
    field(name).dispatchEvent(new Event('input', { bubbles: true }))
  }
  const fire = async (id: string, event = 'change'): Promise<void> => {
    $(id).dispatchEvent(new Event(event, { cancelable: true }))
    await settle()
    await settle()
  }
  const posted = () => sent.filter((c) => c.method === 'POST' && !c.path.includes('session')).map((c) => [c.path, c.body])
  const signIn = async (who: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<void> => {
    server.more = {
      'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' },
      'v1/whoami': who,
      'v1/learnings': [],
      'v1/repos': { rules: ['github.com/acme/app', 'github.com/acme/*'] },
      'v1/repos/remove': { rules: [] },
      'v1/savers': { savers: ['github', 'later'] },
      'v1/settings/limits': LIMITS,
      'v1/settings/review': { ok: true },
      ...more
    }
    await open('')
    type('code', 'inv_abc')
    await fire('signin', 'submit')
  }
  const show = async (): Promise<void> => {
    tab().click()
    await settle()
    await settle()
  }
  const creator = { role: 'admin', owner: true, reviewBy: 'admin', secondPerson: false }

  it('is not there for a member', async () => {
    await signIn({ role: 'member', reviewBy: 'members' })
    expect(tab().hidden).toBe(true)
  })

  it('shows what is in force, with All for history that is never deleted', async () => {
    await signIn(creator)
    expect(tab().hidden).toBe(false)
    await show()
    expect(all('#repo-rules .member').map((r) => r.textContent)).toEqual(['github.com/acme/appRemove', 'github.com/acme/*every repository of this ownerRemove'])
    expect($<HTMLSelectElement>('review-by').value).toBe('admin')
    expect(field('lessonsPerDay').value).toBe('1000')
    expect(field('historyDays').placeholder).toBe('All')
    expect($<HTMLButtonElement>('save-limits').disabled).toBe(true)
    expect(all('#savers label').map((l) => [l.textContent, l.querySelector('input')!.checked])).toEqual([
      ['GitHub pull requests', true],
      ['Files and context', false],
      ['Linear issues', false],
      ['later', true]
    ])
  })

  it('sends each change to the server', async () => {
    await signIn(creator)
    await show()
    $<HTMLInputElement>('repo-pattern').value = ' gitlab.com/acme/* '
    await fire('add-repo', 'submit')
    expect($<HTMLInputElement>('repo-pattern').value).toBe('')
    all('#repo-rules button')[0].click()
    await settle()
    $<HTMLSelectElement>('review-by').value = 'members'
    await fire('review-by')
    $<HTMLInputElement>('second-person').checked = true
    await fire('second-person')
    all('#savers input')[1].click()
    await settle()
    expect(posted()).toEqual([
      ['v1/repos', { pattern: 'gitlab.com/acme/*' }],
      ['v1/repos/remove', { pattern: 'github.com/acme/app' }],
      ['v1/settings/review', { reviewBy: 'members' }],
      ['v1/settings/review', { secondPerson: true }],
      ['v1/savers', { id: 'files', on: true }]
    ])
  })

  it('asks before the last repository rule goes', async () => {
    await signIn(creator, { 'v1/repos': { rules: ['github.com/acme/app'] } })
    await show()
    const remove = all('#repo-rules button')[0]
    remove.click()
    await settle()
    expect(remove.textContent).toBe('Accept any repository?')
    expect(posted()).toEqual([])
  })

  it('saves only what changed, and warns only before a number of days that can be saved', async () => {
    await signIn(creator)
    await show()
    enter('historyDays', '5')
    expect($('history-warning').hidden).toBe(true)
    enter('historyDays', '90')
    enter('lessonsPerMinute', '')
    expect($('history-warning').textContent).toContain('older than 90 days will be deleted')
    expect($('save-limits').textContent).toBe('Save and delete older activity')
    await fire('limits', 'submit')
    expect($('save-limits').textContent).toBe('Delete older activity: sure?')
    expect(posted()).toEqual([])
    await fire('limits', 'submit')
    expect(posted()).toEqual([['v1/settings/limits', { lessonsPerMinute: null, historyDays: 90 }]])
    expect($('limits-saved').textContent).toBe('Saved.')
  })

  it('does not warn past what the host keeps, and leaves the days to the creator', async () => {
    await signIn({ role: 'admin', owner: false, reviewBy: 'members' }, { 'v1/settings/limits': { ...LIMITS, historyDays: 60, hostHistoryDays: 90 } })
    await show()
    expect(field('historyDays').disabled).toBe(true)
    expect($<HTMLSelectElement>('review-by').disabled).toBe(true)
    expect($<HTMLInputElement>('second-person').disabled).toBe(true)
    expect($('history-note').textContent).toContain('at most 90 days')
    expect($('history-note').textContent).toContain('Only the team’s creator')
  })

  it('says why a change was refused, keeps what was typed, and still says it after the board refreshes', async () => {
    await signIn(creator)
    await show()
    server.fail['v1/settings/limits'] = 400
    enter('lessonsPerDay', '7')
    await fire('limits', 'submit')
    expect($('settings-error').textContent).toBe('no')
    await tick()
    expect($('settings-error').hidden).toBe(false)
    expect(field('lessonsPerDay').value).toBe('7')
    server.fail = { 'v1/settings/review': 403 }
    $<HTMLSelectElement>('review-by').value = 'members'
    await fire('review-by')
    expect($('settings-error').textContent).toBe('no')
    expect($<HTMLSelectElement>('review-by').value).toBe('admin')
  })

  it('keeps typed limits and the same boxes through another change', async () => {
    await signIn(creator)
    await show()
    enter('lessonsPerDay', '50')
    const box = all('#savers input')[1]
    box.click()
    await settle()
    await settle()
    expect(field('lessonsPerDay').value).toBe('50')
    expect($<HTMLButtonElement>('save-limits').disabled).toBe(false)
    expect(all('#savers input')[1]).toBe(box)
  })

  it('follows a limit somebody else changed, so saving does not undo it', async () => {
    await signIn(creator)
    await show()
    enter('lessonsPerMinute', '10')
    server.more['v1/settings/limits'] = { ...LIMITS, limits: { ...LIMITS.limits, lessonsPerDay: 500 }, historyDays: 60 }
    all('#savers input')[1].click()
    await settle()
    await settle()
    expect(field('lessonsPerDay').value).toBe('500')
    expect(field('historyDays').value).toBe('60')
    expect(field('lessonsPerMinute').value).toBe('10')
    await fire('limits', 'submit')
    expect(posted().at(-1)).toEqual(['v1/settings/limits', { lessonsPerMinute: 10 }])
  })

  it('warns when emptying the days box falls back to a shorter server standard', async () => {
    await signIn(creator, { 'v1/settings/limits': { ...LIMITS, historyDays: 365, standardHistoryDays: 90 } })
    await show()
    enter('historyDays', '')
    expect(document.getElementById('history-warning')!.textContent).toContain('older than 90 days')
  })

  it('gives the server’s owner the teams on it and what applies to every one', async () => {
    const SERVER = { teams: [{ slug: 'platform', name: 'Platform', closed: false, path: 't/platform' }, { slug: 'old', name: 'Old', closed: true, path: 't/old' }], defaults: { lessonsPerDay: 500 }, maximums: {}, most: { lessonsPerMinute: 1000, lessonsPerDay: 100000, suggestionsWaiting: 5000, historyDays: 36500 } }
    await signIn(creator, { 'v1/server': SERVER })
    await show()
    await settle()
    const teams = document.getElementById('teams')!
    expect(teams.textContent).toContain('Platform')
    expect(teams.textContent).toContain('closed, its data is kept')
    expect(teams.querySelector('a')!.getAttribute('href')).toBe('t/platform/board')
    const [close, reopen] = [...teams.querySelectorAll('button')]
    close.click()
    await settle()
    expect(close.textContent).toBe('Stop this team: sure?')
    close.click()
    await settle()
    expect(reopen.textContent).toBe('Reopen')
    teams.querySelectorAll('button')[1].click()
    for (let i = 0; i < 6; i++) await settle()
    const box = (name: string) => document.querySelector<HTMLInputElement>(`#server-settings [name="${name}"]`)!
    const type = (name: string, value: string) => {
      box(name).value = value
      box(name).dispatchEvent(new Event('input', { bubbles: true }))
    }
    expect(box('defaults.lessonsPerDay').value).toBe('500')
    type('defaults.lessonsPerDay', '')
    type('maximums.historyDays', '90')
    await fire('server-settings', 'submit')
    expect(posted().filter(([p]) => p === 'v1/server/settings')).toEqual([])
    expect(document.getElementById('save-server')!.textContent).toBe('Delete older activity: sure?')
    await fire('server-settings', 'submit')
    ;(document.getElementById('team-name') as HTMLInputElement).value = 'Mobile'
    ;(document.getElementById('team-slug') as HTMLInputElement).value = 'mobile'
    await fire('add-team', 'submit')
    expect(posted()).toEqual([
      ['v1/server/teams/close', { slug: 'platform', closed: true }],
      ['v1/server/teams/close', { slug: 'old', closed: false }],
      ['v1/server/settings', { defaults: { lessonsPerDay: null }, maximums: { historyDays: 90 } }],
      ['v1/server/teams', { slug: 'mobile', name: 'Mobile' }]
    ])
  })

  it('goes nowhere for a team name the server would not have', async () => {
    await signIn(creator)
    const before = posted().length
    const option = document.createElement('option')
    option.value = '../../evil'
    $('team-switch').append(option)
    $<HTMLSelectElement>('team-switch').value = option.value
    $('team-switch').dispatchEvent(new Event('change'))
    await settle()
    expect(posted()).toHaveLength(before)
  })

  it('lets the app approve only when you allow the code it shows', async () => {
    const hash = 'ab12cd34'.repeat(8)
    const HELP = { asked: [], toHelp: [], reported: [], apps: [{ id: 'x', name: 'Laptop', createdAt: new Date().toISOString() }], settings: { capabilities: [], askers: null, reads: false, prompts: false }, teammates: [] }
    server.more = { 'v1/web/session': { token: 'at_1', refreshToken: 'rt_1', kind: 'selfhosted' }, 'v1/whoami': { ...creator, features: ['help'] }, 'v1/help': HELP, 'v1/learnings': [], 'v1/repos': { rules: [] }, 'v1/savers': { savers: [] }, 'v1/settings/limits': LIMITS }
    await open(`#approve=${hash}&name=Laptop`)
    expect(document.getElementById('signin-app')!.hidden).toBe(false)
    expect(location.hash).toContain('approve=')
    type('code', 'inv_x')
    $('signin').dispatchEvent(new Event('submit', { cancelable: true }))
    for (let i = 0; i < 3; i++) await settle()
    expect(document.getElementById('app-ask')!.hidden).toBe(false)
    expect(document.getElementById('app-code')!.textContent).toBe('AB12-CD34-AB12-CD34')
    expect(document.getElementById('apps')!.textContent).toContain('Laptop')
    expect(sent.some((c) => c.path === 'v1/help/app')).toBe(false)
    press('#app-yes')
    await settle()
    expect(sent.find((c) => c.path === 'v1/help/app')?.body).toEqual({ hash, name: 'Laptop' })
  })

  it('offers somebody who only reads nothing the server would refuse', async () => {
    const HELP = { asked: [], toHelp: [], reported: [{ tag: 'aws', state: 'new', live: true }], settings: { capabilities: [], askers: null, reads: false, prompts: false }, teammates: [] }
    await signIn(creator, { 'v1/help': HELP, 'v1/whoami': { role: 'member', readOnly: true, features: ['help'] } })
    press('[data-view="help"]')
    for (let i = 0; i < 3; i++) await settle()
    expect($('help-status').textContent).toBe('Your sign-in only reads, so you cannot ask for help or offer it.')
    expect([$('help-change').hidden, $('help-new').hidden, $('help-settings').hidden, $('notify-panel').hidden]).toEqual([true, true, true, true])
    expect(all('#help-mine button')).toHaveLength(0)
  })

  it('stops offering another helper once a request is answered', async () => {
    const asked = (first: string) => [{ id: '1', repo: 'github.com/acme/shop', tags: ['figma'], need: 'x', hash: 'h', state: 'open', nobody: false, expiresAt: new Date(Date.now() + 86_400_000).toISOString(), offers: [{ member_id: 'a', name: 'Noa', state: first }, { member_id: 'b', name: 'Omer', state: 'offered' }] }]
    const HELP = { asked: asked('offered'), toHelp: [], reported: [], settings: { capabilities: [], askers: null, reads: false, prompts: false }, teammates: [] }
    await signIn(creator, { 'v1/help': HELP, 'v1/whoami': { ...creator, features: ['help'] } })
    press('[data-view="help"]')
    await settle()
    const asks = () => all('#help-mine button').filter((b) => b.textContent?.startsWith('Ask '))
    expect(asks()).toHaveLength(2)
    server.more['v1/help'] = { ...HELP, asked: asked('sent') }
    press('[data-view="help"]')
    for (let i = 0; i < 3; i++) await settle()
    expect(asks()).toHaveLength(0)
  })

  it('asks everyone in the team unless you choose people, and takes capabilities one at a time', async () => {
    const HELP = { asked: [], toHelp: [], settings: { capabilities: ['figma'], askers: null, reads: false, prompts: false }, teammates: [{ id: 'a', name: 'Noa' }, { id: 'b', name: 'Omer' }] }
    await signIn(creator, { 'v1/help': HELP, 'v1/whoami': { ...creator, features: ['help'] } })
    press('[data-view="help"]')
    await settle()
    expect($('help-status').textContent).toBe('You help with figma. Everyone in this team can ask.')
    press('#help-change')
    for (let i = 0; i < 4; i++) await settle()
    expect($('view-account').hidden).toBe(false)
    expect($('help-askers').hidden).toBe(true)
    $<HTMLInputElement>('help-add').value = 'AWS, Product Spec'
    press('#help-add-button')
    // Saved as it is made, with no Save to remember.
    await settle()
    expect(posted().at(-1)).toEqual(['v1/help/settings', { capabilities: ['figma', 'aws', 'product-spec'], askers: null, reads: false, prompts: false }])
    for (let i = 0; i < 3; i++) await settle()
    press('#help-chips button')
    await settle()
    expect(posted().at(-1)![1]).toMatchObject({ capabilities: [] })
    for (let i = 0; i < 3; i++) await settle()
    $<HTMLInputElement>('help-some').checked = true
    $('help-some').dispatchEvent(new Event('change'))
    expect($('help-askers').hidden).toBe(false)
    await settle()
    expect($('help-saved').textContent).toBe('Pick at least one person.')
    all('#help-askers input')[1].click()
    await settle()
    expect(posted().at(-1)![1]).toMatchObject({ askers: ['b'] })
  })

  it('does not show a change made offline as saved', async () => {
    await signIn(creator)
    await show()
    server.fail = { 'v1/savers': 'offline', 'v1/whoami': 'offline' }
    const box = all('#savers input')[1] as HTMLInputElement
    box.click()
    await settle()
    await settle()
    expect(box.checked).toBe(false)
    expect($('settings-error').hidden).toBe(false)
  })

  it('shows nothing to change until the settings are read, and says why they could not be', async () => {
    await signIn(creator)
    server.fail['v1/repos'] = 500
    await show()
    expect($('settings-panels').hidden).toBe(true)
    expect($('settings-loading').hidden).toBe(true)
    expect($('settings-error').textContent).toBe('no')
  })

  it('names the token savers the app has', async () => {
    const { SAVERS } = await import('../savers')
    for (const saver of SAVERS) expect(web('board.js')).toContain(`${saver.id}: '${saver.title}'`)
  })
})
