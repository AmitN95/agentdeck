// The team console: board, lessons, people. Everything from the server is written as text, never as markup.
'use strict'

// Icons from AgentDeck's own set (src/renderer/src/Icon.tsx): one line style, in the text's colour.
const ICONS = {
  board: 'M5 3.75h4a1.25 1.25 0 0 1 1.25 1.25v14A1.25 1.25 0 0 1 9 20.25H5A1.25 1.25 0 0 1 3.75 19V5A1.25 1.25 0 0 1 5 3.75Z M15 3.75h4A1.25 1.25 0 0 1 20.25 5v7A1.25 1.25 0 0 1 19 13.25h-4A1.25 1.25 0 0 1 13.75 12V5A1.25 1.25 0 0 1 15 3.75Z',
  bolt: 'M13 2.75 5.25 13.5H11l-1 7.75 7.75-10.75H12Z',
  clock: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Z M12 7.5V12l3 2',
  pr: 'M7 4a2.25 2.25 0 1 1 0 4.5A2.25 2.25 0 0 1 7 4Z M7 15.5A2.25 2.25 0 1 1 7 20a2.25 2.25 0 0 1 0-4.5Z M17 15.5a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5Z M7 8.5v7 M17 15.5V10a3 3 0 0 0-3-3h-2.5 M14 4.5 11.5 7 14 9.5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6.5 6.5l11 11 M17.5 6.5l-11 11',
  unassigned: 'M10 4.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z M3.5 19.5c0-3.4 2.8-5.75 6.5-5.75 1.5 0 2.8.4 3.9 1.05 M15.75 15.25l5 5 M20.75 15.25l-5 5',
  person: 'M12 4.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7Z M5 19.75c0-3.5 3.1-6 7-6s7 2.5 7 6',
  ticket: 'M4.5 5.5h15A1.5 1.5 0 0 1 21 7v2.75a2.25 2.25 0 0 0 0 4.5V17a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17v-2.75a2.25 2.25 0 0 0 0-4.5V7a1.5 1.5 0 0 1 1.5-1.5Z M14.5 5.5v13',
  play: 'M8 5.75v12.5a.75.75 0 0 0 1.15.63l9.6-6.25a.75.75 0 0 0 0-1.26l-9.6-6.25A.75.75 0 0 0 8 5.75Z',
  stop: 'M7.5 6h9A1.5 1.5 0 0 1 18 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 16.5v-9A1.5 1.5 0 0 1 7.5 6Z',
  tokens: 'M12 3c4.1 0 7.5 1.1 7.5 2.5S16.1 8 12 8 4.5 6.9 4.5 5.5 7.9 3 12 3Z M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13 M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5',
  popout: 'M14 4h6v6 M20 4l-8 8 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  leave: 'M9.5 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3.5 M15 16.5l4.5-4.5L15 7.5 M19.5 12H9.5',
  appearance: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Z',
  settings: 'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z M10.3 3.6a1.75 1.75 0 0 1 3.4 0l.2.8a1.75 1.75 0 0 0 2.6 1.1l.7-.45a1.75 1.75 0 0 1 2.4 2.4l-.45.7a1.75 1.75 0 0 0 1.1 2.6l.8.2a1.75 1.75 0 0 1 0 3.4l-.8.2a1.75 1.75 0 0 0-1.1 2.6l.45.7a1.75 1.75 0 0 1-2.4 2.4l-.7-.45a1.75 1.75 0 0 0-2.6 1.1l-.2.8a1.75 1.75 0 0 1-3.4 0l-.2-.8a1.75 1.75 0 0 0-2.6-1.1l-.7.45a1.75 1.75 0 0 1-2.4-2.4l.45-.7a1.75 1.75 0 0 0-1.1-2.6l-.8-.2a1.75 1.75 0 0 1 0-3.4l.8-.2a1.75 1.75 0 0 0 1.1-2.6l-.45-.7a1.75 1.75 0 0 1 2.4-2.4l.7.45a1.75 1.75 0 0 0 2.6-1.1Z',
  lesson: 'M12 3.5a6 6 0 0 1 3.5 10.9c-.6.45-1 1.1-1 1.85v.25h-5v-.25c0-.75-.4-1.4-1-1.85A6 6 0 0 1 12 3.5Z M10 19.5h4',
  helping: 'M13.5 10.75 10 7.4a2.3 2.3 0 0 1 3.5-3 2.3 2.3 0 0 1 3.5 3Z M2.75 12.5v8.75 M2.75 14.5l2.5-1c1.2-.5 2.4-.4 3.5.3l1.5.9h3a1.6 1.6 0 0 1 0 3.2H9.5 M13.25 17.9l5.4-2.6a1.7 1.7 0 0 1 1.7 2.9l-5.1 3.2c-.9.5-1.9.6-2.9.4l-9.6-2.3',
  people: 'M9 5a3.25 3.25 0 1 1 0 6.5A3.25 3.25 0 0 1 9 5Z M2.75 19c0-3.2 2.7-5.25 6.25-5.25s6.25 2.05 6.25 5.25 M16 5.25a3.25 3.25 0 0 1 0 6 M17.5 14c2.3.5 3.75 2.3 3.75 5',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'
}
const COLUMNS = [
  { id: 'waiting', name: 'Needs a person', icon: 'clock', tone: 'amber', hint: 'agents waiting', none: 'No agent is waiting.' },
  { id: 'working', name: 'Working', icon: 'bolt', tone: 'green', hint: 'tickets in progress', none: 'Nothing in progress.' },
  { id: 'review', name: 'In review', icon: 'pr', tone: 'blue', hint: 'open pull requests', none: 'Nothing to review.' },
  { id: 'merged', name: 'Merged', icon: 'check', tone: 'violet', hint: 'in the last 30 days', none: 'Nothing merged yet.' },
  { id: 'idle', name: 'No one on it', icon: 'unassigned', tone: 'gray', none: '' }
]

const $ = (id) => document.getElementById(id)
const el = (tag, className, ...children) => {
  const e = document.createElement(tag)
  if (className) e.className = className
  e.append(...children.filter((c) => c !== undefined && c !== null && c !== false))
  return e
}
function icon(name, size = 15) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, v)
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', ICONS[name])
  svg.append(path)
  if (name === 'appearance') {
    const half = document.createElementNS(ns, 'path')
    half.setAttribute('d', 'M12 3.5v17a8.5 8.5 0 0 0 0-17Z')
    half.setAttribute('fill', 'currentColor')
    svg.append(half)
  }
  return svg
}

const SIGNED_OUT = 'Signed out. Sign in again, or open the board from AgentDeck.'
const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`
}
const repoName = (repo) => repo.split('/').filter(Boolean).slice(-2).join('/')
/** A GitHub issue's number is enough on a card that names its repository underneath. */
const shortId = (t) => (t.ticket.startsWith(`${repoName(t.repo)}#`) ? t.ticket.slice(repoName(t.repo).length) : t.ticket)
const avatarClass = (name) => `avatar c${[...name].reduce((n, c) => n + c.codePointAt(0), 0) % 6}`
const initials = (name) => name.split(/\s+/).map((w) => [...w][0]).slice(0, 2).join('').toUpperCase()

// Every team's console is on the same origin, so what is kept is kept under the team's own path.
const ROOT = location.pathname.replace(/(t\/[^/]+\/)?(board|review)$/, '')
const SLUG = /\/t\/([^/]+)\/(board|review)$/.exec(location.pathname)?.[1] ?? ''
const key = (name) => (SLUG ? `${SLUG}:${name}` : name)
let token = sessionStorage.getItem(key('board'))
// Held by a sign-in with a code: it may review lessons and manage people, and renews itself. A link from the app only reads.
let refreshToken = sessionStorage.getItem(key('refresh'))
let renewing
let me = null
let kind = sessionStorage.getItem(key('kind')) || 'selfhosted'
let lessons = null
let lessonKind = 'suggested'
const edits = new Map()
let members = null
let timer
let data
let drawn = ''
let repo = ''
let mine = false
let face = ''
let layout = 'board'
let teams = null
let view = 'board'
let opened = 0

const failure = (r, answer) => Object.assign(new Error(answer.error || `The server answered ${r.status}`), { status: r.status })

// Addresses are relative, so a server published under a path still works.
async function send(path, method, bearer, body) {
  const r = await fetch(path, { method, headers: { ...(bearer && { authorization: `Bearer ${bearer}` }), ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }), cache: 'no-store' })
  const answer = await r.json().catch(() => ({}))
  if (!r.ok) throw failure(r, answer)
  return answer
}

function keep(pair) {
  token = pair.token
  refreshToken = pair.refreshToken ?? null
  sessionStorage.setItem(key('board'), token)
  if (refreshToken) sessionStorage.setItem(key('refresh'), refreshToken)
  else sessionStorage.removeItem(key('refresh'))
}

async function api(path, method = 'GET', body) {
  try {
    return await send(path, method, token, body)
  } catch (e) {
    if (e.status !== 401 || (!refreshToken && !hostSignsIn())) throw e
    // The hour-long token ran out: renew once, however many calls found out together. When the whole sign-in has
    // ended, a browser the host knows gets a new one.
    renewing ??= (refreshToken ? send('v1/session/refresh', 'POST', null, { refreshToken }) : Promise.reject(e))
      .catch((over) => {
        if (!hostSignsIn()) throw over
        return send('v1/web/session', 'POST')
      })
      .then(keep)
      .finally(() => (renewing = null))
    await renewing
    return send(path, method, token, body)
  }
}

/** A token, or an invite code (which carries one). */
function tokenFrom(typed) {
  const code = typed.trim().replace(/^agentdeck:\/\/join\/?\??(code=)?/i, '')
  if (!code.startsWith('adk1_')) return code
  return JSON.parse(atob(code.slice(5).replace(/-/g, '+').replace(/_/g, '/'))).t
}

/** The one-time code from the app's link: a read-only board. */
async function signInFromLink(code) {
  keep({ token: (await send('v1/board/session', 'POST', code)).token })
}

/** What was typed: an invite or admin code opens the console; any other token the server knows, the board. */
async function signIn(given) {
  try {
    const pair = await send('v1/web/session', 'POST', null, { code: given })
    kind = pair.kind
    sessionStorage.setItem(key('kind'), kind)
    keep(pair)
  } catch (e) {
    // Where the host decides who is in the team, this server has no v1/web/session: a token still opens the board.
    if ((e.status !== 401 && e.status !== 404) || given.startsWith('inv_')) throw e
    await signInFromLink(given)
  }
}

function showSignIn(message) {
  clearInterval(timer)
  badge(0)
  // An app asking to approve keeps its place: sign in first, then answer it.
  const forApp = location.hash.startsWith('#approve=')
  $('signin-app').hidden = !forApp
  if (location.hash && !forApp && !location.hash.startsWith('#code=')) history.replaceState(null, '', location.pathname)
  token = null
  data = null
  drawn = ''
  refreshToken = null
  me = lessons = members = settings = help = null
  helpDrawn = ''
  view = 'board'
  face = ''
  teams = null
  for (const id of ['help-reported', 'notify-token', 'team-cards', 'all-columns', 'list', 'people-filter']) $(id).replaceChildren()
  $('notify-new').hidden = true
  for (const id of ['help-mine', 'help-askers', 'passkeys']) $(id).replaceChildren()
  edits.clear()
  sessionStorage.removeItem(key('board'))
  sessionStorage.removeItem(key('refresh'))
  $('code-box').replaceChildren()
  $('code-box').hidden = true
  if ($('sheet').open) $('sheet').close()
  $('app').hidden = true
  $('signin').hidden = false
  $('signin-error').textContent = message || ''
  $('signin-error').hidden = !message
}

function fail(message) {
  $('error').textContent = message || ''
  $('error').hidden = !message
  $('live').className = message ? 'live off' : 'live'
  $('live').lastElementChild.textContent = message ? 'Not updating' : 'Live'
}

/** Why a session waits, when its agent said. */
const WAITS = { approval: 'waiting for approval', question: 'waiting for an answer', error: 'stopped on an error', access: 'missing access', checks: 'blocked by failing checks', dependency: 'waiting for other work' }

function person(name, detail, status) {
  const a = el('span', avatarClass(name), initials(name))
  a.setAttribute('aria-hidden', 'true')
  return el('span', `person ${status || ''}`, a, el('span', '', el('span', '', name), el('small', '', detail)))
}

function chip(tone, iconName, text) {
  return el('span', `chip ${tone}`, iconName && icon(iconName, 12), text)
}

function prChip(pr) {
  const [tone, checks] = { pass: ['green', 'checks pass'], fail: ['amber', 'checks failing'], pending: ['amber', 'checks running'], none: ['blue', ''] }[pr.checks]
  const merged = pr.state === 'merged'
  const state = merged ? 'merged' : pr.state === 'open' ? '' : pr.state
  const c = chip(merged ? 'violet' : pr.state === 'closed' || pr.state === 'draft' ? 'gray' : tone, 'pr', [`#${pr.number}`, state, merged ? '' : checks].filter(Boolean).join(' · '))
  if (!merged && pr.checks === 'fail') c.style.setProperty('--tone', 'var(--t-red)')
  return c
}

function card(t) {
  const people = t.sessions.map((s) => person(s.user, `${s.agent}${s.model ? ` · ${s.model}` : ''} · ${s.status === 'running' ? 'working' : (WAITS[s.reason] ?? 'waiting')}`, s.status))
  if (!people.length && t.holder) people.push(person(t.holder.user, t.holder.mine ? 'yours' : 'on it', ''))
  const time = el('time', '', ago(t.lastAt))
  time.dateTime = t.lastAt
  const chips = [t.pr && prChip(t.pr), t.myTokens && chip('gray', 'tokens', `${short(t.myTokens)} yours`)].filter(Boolean)
  const b = el('button', 'card', el('span', 'card-head', el('strong', '', shortId(t)), time), el('span', 'card-repo', repoName(t.repo)), ...people, chips.length ? el('span', 'chips', ...chips) : null)
  b.type = 'button'
  b.dataset.ticket = t.ticket
  b.addEventListener('click', () => openSheet(t))
  return b
}

const EVENT = {
  'session.started': ['play', 'green', 'started a session'],
  'session.status': ['bolt', 'green', ''],
  'session.ended': ['stop', 'gray', 'ended a session'],
  'ticket.claimed': ['ticket', 'blue', 'took the ticket'],
  'ticket.released': ['unassigned', 'gray', 'released the ticket'],
  'pr.updated': ['pr', 'violet', 'pull request']
}

function eventRow(e) {
  let [name, tone, text] = EVENT[e.type] || ['ticket', 'gray', e.type]
  if (e.type === 'session.status') [name, tone, text] = e.status === 'running' ? ['bolt', 'green', 'is working'] : ['clock', 'amber', e.reason in WAITS ? `${e.reason === 'error' ? '' : 'is '}${WAITS[e.reason]}` : 'is waiting for a person']
  if (e.type === 'pr.updated' && e.pr) text = `pull request #${Number(e.pr.number)} is ${e.pr.state}${e.pr.checks === 'none' ? '' : `, checks ${e.pr.checks}`}`
  const time = el('small', '', when(e.at))
  return el('li', '', el('span', `mark ${tone}`, icon(name, 14)), el('span', '', el('span', '', el('strong', '', e.user), ` ${text}`), time))
}

async function openSheet(t) {
  // Another ticket may be opened before this one's history arrives.
  const mineToFill = ++opened
  $('sheet-title').textContent = t.ticket
  $('sheet-repo').textContent = t.repo
  const column = COLUMNS.find((c) => c.id === t.column)
  const facts = [el('span', 'chips', chip(column.tone, column.icon, column.name), t.pr && prChip(t.pr))]
  if (t.holder) facts.push(person(t.holder.user, t.holder.mine ? 'You hold this ticket' : 'Holds this ticket', ''))
  if (t.pr && /^github\.com\/[\w.-]+\/[\w.-]+$/.test(t.repo)) {
    const a = el('a', '', icon('popout'), `Open pull request #${Number(t.pr.number)} on GitHub`)
    a.href = `https://${t.repo}/pull/${Number(t.pr.number)}`
    a.rel = 'noreferrer'
    a.target = '_blank'
    facts.push(a)
  }
  $('sheet-facts').replaceChildren(...facts)
  $('events').replaceChildren(el('li', 'skeleton'))
  $('sheet').showModal()
  try {
    const { events } = await api(`v1/events?limit=1000&ticket=${encodeURIComponent(t.ticket)}`)
    if (mineToFill !== opened) return
    // Newest first: what just happened is what you opened this for.
    $('events').replaceChildren(...(events.length ? events.reverse().map(eventRow) : [el('li', '', el('span', 'mark', icon('clock', 14)), 'Nothing recorded yet.')]))
  } catch (e) {
    if (mineToFill !== opened) return
    $('events').replaceChildren(el('li', '', el('span', 'mark amber', icon('clock', 14)), e.message))
  }
}

const peopleOn = (t) => [...new Set([t.holder?.user, ...t.sessions.map((s) => s.user)].filter(Boolean))]

/** The people with work on the board, to show one of them at a time. */
function drawFaces() {
  const names = [...new Set(data.tickets.flatMap(peopleOn))].sort()
  if (!names.includes(face)) face = ''
  $('people-filter').replaceChildren(
    ...names.map((name) => {
      const b = el('button', '', el('span', avatarClass(name), initials(name)))
      b.type = 'button'
      b.title = name
      b.setAttribute('aria-label', name)
      b.setAttribute('aria-pressed', String(face === name))
      b.addEventListener('click', () => {
        face = face === name ? '' : name
        draw()
      })
      return b
    })
  )
}

function drawList(list) {
  const head = el('tr', '', ...['Ticket', 'Status', 'Who', 'Repository', 'Updated'].map((t) => el('th', '', t)))
  const rows = list.map((t) => {
    const column = COLUMNS.find((c) => c.id === t.column)
    const row = el('tr', '', el('td', '', el('strong', '', t.ticket)), el('td', '', chip(column.tone, column.icon, column.name)), el('td', '', peopleOn(t).join(', ')), el('td', 'muted', repoName(t.repo)), el('td', 'muted', ago(t.lastAt)))
    row.tabIndex = 0
    row.addEventListener('click', () => openSheet(t))
    row.addEventListener('keydown', (e) => e.key === 'Enter' && openSheet(t))
    return row
  })
  $('list').replaceChildren(el('table', 'list', el('thead', '', head), el('tbody', '', ...rows)))
}

/** Every team at once, for the server's owner. */
async function loadOverview() {
  teams = (await api('v1/server/overview')).teams
  drawOverview()
}

function drawOverview() {
  if (!teams) return
  const counted = (t, column) => t.tickets.filter((x) => x.column === column).length
  $('team-cards').replaceChildren(
    ...teams.map((t) => {
      const b = el('button', 'tile team-tile', el('strong', '', t.name), el('small', '', `${counted(t, 'waiting')} ${counted(t, 'waiting') === 1 ? 'needs' : 'need'} a person · ${counted(t, 'working')} working · ${counted(t, 'review')} in review`))
      b.type = 'button'
      b.addEventListener('click', () => void enterTeam(t.slug).catch((e) => fail(e.message)))
      return b
    })
  )
  $('all-columns').replaceChildren(
    ...COLUMNS.filter((c) => c.id !== 'idle').map((c) => {
      const cards = teams.flatMap((t) =>
        t.tickets
          .filter((x) => x.column === c.id)
          .map((x) => {
            const b = el('button', 'card', el('span', 'card-head', el('strong', '', x.ticket), el('time', '', ago(x.lastAt))), el('span', 'card-repo', `${t.name} · ${repoName(x.repo)}`), el('span', 'card-repo', peopleOn(x).join(', ')))
            b.type = 'button'
            b.addEventListener('click', () => void enterTeam(t.slug, x.ticket).catch((e) => fail(e.message)))
            return b
          })
      )
      return el('section', `column ${c.tone}`, el('h2', '', icon(c.icon), c.name, el('span', 'count', String(cards.length))), ...(cards.length ? cards : [el('p', '', c.none)]))
    })
  )
}

/** Skills the agent reported: nothing is offered until it is approved here, once. */
function drawReported() {
  const decide = (tag, state) => () => helpDo('skill', { tag, state }).then(() => drawReported())
  const listed = help.reported ?? []
  $('help-reported').replaceChildren(
    ...(listed.length ? [el('p', 'muted', 'Your agent says it can help with')] : []),
    ...listed.map((r) =>
      el(
        'div',
        'skill',
        el('span', '', r.tag, ' ', el('small', 'muted', r.state === 'offered' ? (r.live ? 'offered · a session has it now' : 'offered · when a session has it') : r.state === 'never' ? 'hidden' : 'not offered yet')),
        el('div', 'row', r.state !== 'offered' && action('Offer', 'primary', decide(r.tag, 'offered')), r.state !== 'never' && action('Hide', '', decide(r.tag, 'never')))
      )
    )
  )
  $('notify-state').textContent = help.notify ? `On until ${when(help.notify.until)}.` : 'Off.'
  $('notify-off').hidden = !help.notify
  $('notify-on').textContent = help.notify ? 'Get a new token' : 'Get a token'
  // A sign-in that only reads is offered nothing the server would refuse; what is already on can still be turned off.
  const reader = !!me?.readOnly
  $('help-settings').hidden = reader
  $('help-change').hidden = reader
  $('notify-on').hidden = reader
  $('notify-panel').hidden = reader && !help.notify
}

async function newNotifyToken() {
  const { token: made } = await api('v1/help/notify', 'POST', {})
  const server = new URL('.', location.href).href.replace(/\/$/, '')
  $('notify-token').textContent = made
  $('notify-command').textContent = `curl -fsS ${server}/notify.mjs -o agentdeck-notify.mjs && node agentdeck-notify.mjs install ${server}`
  $('notify-new').hidden = false
  await loadHelp()
  drawReported()
}

function shown() {
  const words = $('search').value.trim().toLowerCase()
  return data.tickets.filter(
    (t) =>
      (!repo || t.repo === repo) &&
      (!mine || t.holder?.mine || t.myTokens || t.sessions.some((s) => s.user === data.you)) &&
      (!face || peopleOn(t).includes(face)) &&
      (!words || `${t.ticket} ${t.repo} ${t.holder?.user ?? ''} ${t.sessions.map((s) => s.user).join(' ')}`.toLowerCase().includes(words))
  )
}

function empty(filtered) {
  const img = el('img')
  img.src = 'mark.svg'
  img.alt = ''
  img.width = img.height = 96
  const parts = [img, el('h2', '', filtered ? 'No tickets match' : 'No tickets yet'), el('p', '', filtered ? 'Try another search, or show every repository.' : 'Work started in AgentDeck or by a connected assistant appears here.')]
  if (filtered) {
    const b = el('button', '', 'Clear filters')
    b.type = 'button'
    b.addEventListener('click', () => {
      repo = ''
      mine = false
      $('search').value = ''
      draw()
    })
    parts.push(b)
  }
  return parts
}

function drawRepos() {
  const items = view === 'lessons' ? ofKind(lessonKind) : data.tickets
  const counts = new Map()
  for (const t of items) counts.set(t.repo, (counts.get(t.repo) || 0) + 1)
  const row = (value, label, n) => {
    const b = el('button', 'repo', icon(value ? 'ticket' : 'board'), el('span', '', label), el('span', 'count', String(n)))
    b.type = 'button'
    b.title = value || label
    b.dataset.repo = value
    b.setAttribute('aria-pressed', String(repo === value))
    b.addEventListener('click', () => {
      repo = value
      draw()
    })
    return b
  }
  $('repos').replaceChildren(row('', 'All repositories', items.length), ...[...counts].sort().map(([r, n]) => row(r, repoName(r), n)))
}

function drawTotals() {
  const { repos, models, minTickets, minPeople } = data.totals
  $('rule').textContent = `Your own tokens show on your tickets. Totals appear only for ${minTickets} or more tickets from ${minPeople} or more people, and never per person. Sharing is each person's choice in AgentDeck.`
  const panel = (title, rows, label) => {
    const most = Math.max(...rows.map((r) => r.tokens), 1)
    return el(
      'section',
      'panel',
      el('h2', '', title),
      ...rows.map((r) => {
        const bar = el('i')
        bar.style.setProperty('--share', `${Math.max(2, Math.round((r.tokens / most) * 100))}%`)
        return el('div', 'meter', el('span', '', label(r.name)), el('b', '', short(r.tokens)), el('small', '', `${r.tickets} tickets`), bar)
      })
    )
  }
  const panels = [repos.length && panel('By repository', repos, repoName), models.length && panel('By model', models, (m) => m)].filter(Boolean)
  $('totals').replaceChildren(...(panels.length ? panels : [el('p', 'note', 'No total is large enough to show yet.')]))
}

const TITLES = { teams: 'All teams', board: 'Board', lessons: 'Lessons', help: 'Help', people: 'People', tokens: 'Tokens', settings: 'Team settings', connect: 'Connect', account: 'My account', server: 'Teams & server' }
const admin = () => me?.role === 'admin'
const reviews = () => !me?.readOnly && (admin() || me?.reviewBy === 'members')

function action(label, className, run) {
  const b = el('button', className, label)
  b.type = 'button'
  b.addEventListener('click', async () => {
    fail()
    b.disabled = true
    try {
      await run()
    } catch (e) {
      fail(e.message)
    }
    b.disabled = false
  })
  return b
}

async function loadLessons() {
  const all = []
  for (let after = ''; ; ) {
    const page = await api(`v1/learnings?all=1&review=1&after=${after}`)
    if (!page.length) break
    all.push(...page)
    after = page[page.length - 1].id
  }
  // Rejected ones are kept for an admin only: their text is still stored, and can be erased.
  lessons = all.filter((l) => l.status !== 'rejected' || admin()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

const ofKind = (k) => (lessons || []).filter((l) => (l.status || 'approved') === k)

const erased = (l) => l.status === 'rejected' && /^Erased by /.test(l.text)

async function erase(lesson) {
  await api('v1/erase', 'POST', { kind: 'lesson', id: lesson.id })
  await loadLessons()
  draw()
}

async function decide(lesson, decision, text) {
  await api('v1/learnings/decide', 'POST', { id: lesson.id, action: decision, ...(text !== undefined && { text }) })
  edits.delete(lesson.id)
  await loadLessons()
  draw()
}

function lessonCard(l) {
  const head = el('div', 'card-head', el('span', 'card-repo', `${repoName(l.repo)} · ${l.author}`), el('time', 'muted', ago(l.createdAt)))
  const box = el('article', 'panel lesson', head)
  if (l.status === 'suggested' && reviews()) {
    const text = el('textarea')
    text.value = edits.get(l.id) ?? l.text
    text.rows = 3
    text.maxLength = 4000
    text.setAttribute('aria-label', 'Lesson text')
    text.addEventListener('input', () => edits.set(l.id, text.value))
    box.append(text, el('div', 'row', action('Approve', 'primary', () => decide(l, 'approve', text.value)), action('Reject', '', () => decide(l, 'reject'))))
  } else {
    box.append(el('p', '', l.text))
    if (!l.status && admin()) box.append(el('div', 'row', confirmed('Remove', () => decide(l, 'reject'))))
  }
  if (admin() && !erased(l)) box.append(el('div', 'row', confirmed('Erase text', () => erase(l), 'Erase for good?')))
  return box
}

/** A button that asks once more before it does something that cannot be taken back. */
function confirmed(label, run, ask = `${label}: sure?`) {
  let sure = false
  const b = action(label, 'danger', async () => {
    if (sure) return run()
    sure = true
    b.textContent = ask
  })
  return b
}

function drawLessons() {
  const words = $('search').value.trim().toLowerCase()
  const list = ofKind(lessonKind).filter((l) => (!repo || l.repo === repo) && (!words || `${l.text} ${l.repo} ${l.author}`.toLowerCase().includes(words)))
  for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === lessonKind))
  const none = { suggested: 'Nothing is waiting. What an assistant suggests shows up here, and reaches nobody until approved.', approved: 'No approved lessons yet.', rejected: 'Nothing was rejected or removed.' }[lessonKind]
  document.querySelector('[data-kind="rejected"]').hidden = !admin()
  $('lessons').replaceChildren(...(list.length ? list.map(lessonCard) : [el('p', 'note', lessons ? none : 'Loading…')]))
}

async function loadMembers() {
  members = await api('v1/members')
}

function showCode(name, invite) {
  const code = 'adk1_' + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ u: new URL('.', location.href).href.replace(/\/$/, ''), t: invite.token, k: kind, n: data.team })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const message = `Join ${data.team} on AgentDeck: open ${new URL('connect', location.href).href} and use this code (works once, until ${when(invite.expiresAt)}):\n${code}`
  const copy = action('Copy message', 'primary', async () => {
    await navigator.clipboard?.writeText(message)
    copy.textContent = 'Copied'
  })
  $('code-box').replaceChildren(el('h2', '', `Invite for ${name}`), el('p', 'muted', 'Send it privately. It is shown only now.'), el('div', 'copy tall', el('code', '', message), copy))
  $('code-box').hidden = false
}

async function change(path, body) {
  await api(path, 'POST', body)
  await loadMembers()
  draw()
}

function memberRow(m) {
  const state = m.revoked ? 'removed' : m.neverJoined ? 'invited, not joined yet' : m.role
  const row = el('div', 'member', el('span', avatarClass(m.name), initials(m.name)), el('span', 'who', el('span', '', m.name), el('small', 'muted', state)))
  if (m.revoked) return row
  // The server decides who may; these only keep what it would refuse out of sight.
  if (me.owner || (m.role !== 'admin' && m.neverJoined))
    row.append(
      action('New code', '', async () => {
        showCode(m.name, await api('v1/members/invite', 'POST', { id: m.id }))
      })
    )
  if (me.owner) row.append(action(m.role === 'admin' ? 'Make member' : 'Make admin', '', () => change('v1/members/role', { id: m.id, role: m.role === 'admin' ? 'member' : 'admin' })))
  if (me.owner || m.role !== 'admin') row.append(confirmed('Remove', () => change('v1/members/revoke', { id: m.id })))
  return row
}

function drawPeople() {
  $('members').replaceChildren(...(members?.length ? members.map(memberRow) : [el('p', 'note', members ? 'Nobody has been invited yet.' : 'Loading…')]))
}

// The token savers are built into the app; the server keeps only their ids.
const SAVER_TITLES = { github: 'GitHub pull requests', files: 'Files and context', linear: 'Linear issues' }
const LIMIT_NAMES = ['lessonsPerMinute', 'lessonsPerDay', 'suggestionsWaiting']
let settings

/** Its own line, which the board's refresh leaves alone; it stays until the next change. */
function refused(message = '') {
  const line = $(view === 'server' ? 'server-error' : 'settings-error')
  line.textContent = message
  line.hidden = !message
  if (message) line.scrollIntoView?.({ block: 'nearest' })
}

async function loadSettings() {
  me = await api('v1/whoami')
  const [repos, savers, limits] = await Promise.all([api('v1/repos'), api('v1/savers'), api('v1/settings/limits')])
  // Only the owner of a server that can hold several teams has these; a further team's console answers 404.
  const server = me.owner
    ? await api('v1/server').catch((e) => {
        if (e.status === 404) return null
        throw e
      })
    : null
  settings = { rules: repos.rules, savers: savers.savers, limits, server }
}

/**
 * Sends one change and shows what is in force afterwards. The limits form is left as typed. Offline or refused, the page
 * goes back to what was last read and says why.
 */
async function set(path, body) {
  refused()
  let done = false
  try {
    await api(path, 'POST', body)
    done = true
    await loadSettings()
  } catch (e) {
    refused(e.message)
    await loadSettings().catch(() => {})
  }
  drawSettings()
  return done
}

/** `limitsToo` refills the limits form: on opening the tab and after saving it, never while something is typed in it. */
function drawSettings(limitsToo = false) {
  $('settings-loading').hidden = !!settings
  $('settings-panels').hidden = !settings
  if (!settings) return
  const { rules, savers, limits } = settings
  $('repo-note').textContent = rules.length
    ? 'The team accepts only these repositories: sessions, lessons and tickets on any other stay off the server.'
    : 'The team accepts any repository. List the ones it may hold to keep the rest off the server.'
  $('repo-rules').replaceChildren(
    ...rules.map((r) => {
      const remove = () => set('v1/repos/remove', { pattern: r })
      // Removing the last one opens the team to every repository, so it asks first.
      const button = rules.length === 1 ? confirmed('Remove', remove, 'Accept any repository?') : action('Remove', '', remove)
      return el('div', 'member', el('span', 'who', el('span', '', r), el('small', 'muted', r.endsWith('/*') ? 'every repository of this owner' : '')), button)
    })
  )

  $('review-note').textContent = me.owner ? 'A lesson an AI agent writes waits as a suggestion until a person approves it.' : 'Only the team’s creator can change who approves lessons.'
  $('review-by').value = me.reviewBy
  $('second-person').checked = !!me.secondPerson
  $('personal-data').value = me.personalData ?? 'warn'
  $('personal-data').closest('.setting').hidden = !me.personalData
  $('review-by').disabled = $('second-person').disabled = $('personal-data').disabled = !me.owner

  fillLimits(!limitsToo)
  drawServer(!limitsToo)
  drawSavers()
}

/** What each box was last filled with: a box that differs from it was typed in. */
let filled = {}

/** With `keepTyped`, a box somebody typed in stays, and the others follow what is in force now. */
function fillLimits(keepTyped) {
  const { limits } = settings
  const form = $('limits').elements
  const put = (name, value) => {
    if (!keepTyped || form[name].value === filled[name]) form[name].value = value
    filled[name] = String(value)
  }
  for (const name of LIMIT_NAMES) {
    put(name, limits.limits[name])
    form[name].max = limits.maximums[name]
  }
  put('historyDays', limits.historyDays ?? '')
  form.historyDays.min = limits.minHistoryDays
  form.historyDays.max = limits.hostHistoryDays ?? 36_500
  form.historyDays.placeholder = String(limits.hostHistoryDays ?? 'All')
  form.historyDays.disabled = !me.owner
  $('history-note').textContent = `${limits.hostHistoryDays ? `This server keeps at most ${limits.hostHistoryDays} days.` : 'Left at All, nothing is deleted.'} Lessons and the decision history are always kept.${me.owner ? '' : ' Only the team’s creator can change the days.'}`

  limitsChanged()
}

/** Boxes are kept between redraws, so the keyboard stays where it was. */
function drawSavers() {
  const on = settings.savers
  const ids = Object.keys({ ...SAVER_TITLES, ...Object.fromEntries(on.map((id) => [id, id])) })
  if (ids.join() !== [...$('savers').querySelectorAll('input')].map((i) => i.value).join()) {
    $('savers').replaceChildren(
      ...ids.map((id) => {
        const box = el('input')
        box.type = 'checkbox'
        box.value = id
        box.addEventListener('change', () => void set('v1/savers', { id, on: box.checked }))
        return el('label', 'setting check', box, el('span', '', SAVER_TITLES[id] ?? id))
      })
    )
  }
  for (const box of $('savers').querySelectorAll('input')) box.checked = on.includes(box.value)
}

/** What the limits form would change: only what differs, so an untouched limit keeps following the standard one. */
let serverFilled = {}

function drawServer(keepTyped) {
  const { server } = settings
  $('teams-panel').hidden = $('server-settings').hidden = !server?.teams
  if (!server?.teams) return
  $('teams').replaceChildren(
    ...server.teams.map((t) => {
      const close = () => set('v1/server/teams/close', { slug: t.slug, closed: !t.closed })
      const open = el('a', '', 'Manage')
      open.href = `${t.path}/board`
      open.addEventListener('click', (e) => {
        e.preventDefault()
        void enterTeam(t.slug).catch((err) => refused(err.message))
      })
      return el('div', 'member', el('span', 'who', el('span', '', t.name), t.closed ? el('small', 'muted', 'closed, its data is kept') : open), t.closed ? action('Reopen', '', close) : confirmed('Close', close, 'Stop this team: sure?'))
    })
  )
  const form = $('server-settings').elements
  for (const kind of ['defaults', 'maximums']) {
    for (const name of [...LIMIT_NAMES, 'historyDays']) {
      const box = `${kind}.${name}`
      const value = String(server[kind][name] ?? '')
      if (!keepTyped || form[box].value === serverFilled[box]) form[box].value = value
      serverFilled[box] = value
      form[box].max = server.most[name]
      form[box].placeholder = name === 'historyDays' ? 'All' : 'Built in'
    }
  }
  serverChanged()
}

function serverChange() {
  const form = $('server-settings').elements
  const change = {}
  for (const kind of ['defaults', 'maximums']) {
    for (const name of [...LIMIT_NAMES, 'historyDays']) {
      const typed = form[`${kind}.${name}`].value
      if (typed === String(settings.server[kind][name] ?? '')) continue
      change[kind] = { ...change[kind], [name]: typed === '' ? null : Number(typed) }
    }
  }
  return change
}

/** Setting a number of days for every team deletes history, so it takes a second press. */
let sureForAll = false

function serverChanged() {
  sureForAll = false
  const change = serverChange()
  // Only a shorter time than before deletes anything: raising it, or emptying the box, keeps more.
  const days = ['defaults', 'maximums'].flatMap((kind) => {
    const next = change[kind]?.historyDays
    return next && next < (settings.server[kind].historyDays ?? Infinity) ? [next] : []
  })
  $('server-warning').textContent = days.length ? `Teams can lose activity older than ${Math.min(...days)} days within an hour. This cannot be undone.` : ''
  $('server-warning').hidden = !days.length
  $('save-server').textContent = 'Save for every team'
  $('save-server').disabled = !Object.keys(change).length
}

function limitsChange() {
  const { limits, historyDays } = settings.limits
  const form = $('limits').elements
  const change = {}
  for (const name of LIMIT_NAMES) if (form[name].value !== String(limits[name])) change[name] = form[name].value === '' ? null : Number(form[name].value)
  const days = form.historyDays.value === '' ? null : Number(form.historyDays.value)
  if (me.owner && days !== historyDays) change.historyDays = days
  return change
}

/** Saving a number that deletes history takes a second press. */
let sureToDelete = false

function limitsChanged() {
  sureToDelete = false
  const change = limitsChange()
  const { historyDays, hostHistoryDays, minHistoryDays, standardHistoryDays } = settings.limits
  // An emptied box falls back to the server's standard, which can be shorter than what the team keeps now.
  const days = change.historyDays === null ? standardHistoryDays : change.historyDays
  const kept = [historyDays, hostHistoryDays].filter(Boolean)
  // No warning for a number that cannot be saved.
  const deletes = !!days && Number.isInteger(days) && days >= minHistoryDays && days <= (hostHistoryDays ?? 36_500) && (!kept.length || days < Math.min(...kept))
  $('history-warning').textContent = deletes ? `Activity older than ${days} days will be deleted within an hour. This cannot be undone.` : ''
  $('history-warning').hidden = !deletes
  $('save-limits').textContent = deletes ? 'Save and delete older activity' : 'Save limits'
  $('save-limits').disabled = !Object.keys(change).length
  return deletes
}

function subtitle() {
  if (view === 'settings') return `Only for ${data.team}.`
  if (view === 'server') return 'What applies to the whole server.'
  if (view === 'account') return 'Yours in this team.'
  if (view === 'teams') return 'Work across every team on this server.'
  if (view === 'lessons') return `${ofKind('suggested').length} waiting for review · ${ofKind('approved').length} approved`
  if (view === 'people') return 'Each person gets their own one-time code.'
  if (view === 'help') return 'What your agent asked for, and what teammates ask of you.'
  if (view === 'connect') return 'Add this team to Claude. No app needed.'
  const live = data.tickets.flatMap((t) => t.sessions)
  const people = new Set(live.map((s) => s.user)).size
  return `${data.tickets.length} ticket${data.tickets.length === 1 ? '' : 's'} in the last ${data.days} days · ${people} ${people === 1 ? 'person' : 'people'} working now`
}

// Asking the team for help. Everything others wrote is put on the page as text, never as HTML.
let help = null
let helpDrawn = ''

async function loadHelp(fill) {
  help = await api('v1/help')
  if (fill) fillHelpSettings()
  if (JSON.stringify(help) !== helpDrawn) drawHelp()
}

async function helpDo(path, body) {
  try {
    await api(`v1/help/${path}`, 'POST', body)
  } finally {
    // Also after a refusal: what changed meanwhile has to be read again. Not empty, so the buttons that moved wait.
    helpDrawn = 'again'
    await loadHelp()
  }
}

let capabilities = []

function drawChips() {
  $('help-chips').replaceChildren(
    ...capabilities.map((name) => {
      const chip = el('button', 'pick on', `${name} ×`)
      chip.type = 'button'
      chip.setAttribute('aria-label', `Remove ${name}`)
      chip.addEventListener('click', () => {
        capabilities = capabilities.filter((c) => c !== name)
        drawChips()
        autosave()
      })
      return chip
    })
  )
}

function addCapability() {
  for (const name of $('help-add').value.split(',').map((c) => c.trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean)) if (!capabilities.includes(name)) capabilities.push(name)
  $('help-add').value = ''
  drawChips()
}

function helpStatus() {
  if (me?.readOnly) return 'Your sign-in only reads, so you cannot ask for help or offer it.'
  const s = help.settings
  const offered = [...new Set([...s.capabilities, ...(help.reported ?? []).filter((r) => r.state === 'offered').map((r) => r.tag)])]
  if (!offered.length) return 'You are not offering help to teammates.'
  const who = s.askers ? `${s.askers.length} ${s.askers.length === 1 ? 'person' : 'people'} you chose` : 'everyone in this team'
  return `You help with ${offered.join(', ')}. ${who[0].toUpperCase()}${who.slice(1)} can ask.`
}

function fillHelpSettings() {
  const s = help.settings
  capabilities = [...s.capabilities]
  drawChips()
  $('help-add').value = ''
  drawReported()
  $('help-reads').checked = s.reads
  $('help-prompts').checked = s.prompts
  $('help-some').checked = !!s.askers
  $('help-everyone').checked = !s.askers
  $('help-askers').hidden = !s.askers
  $('help-askers').replaceChildren(
    ...help.teammates.map((p) => {
      const box = el('input')
      box.type = 'checkbox'
      box.value = p.id
      box.checked = !!s.askers?.includes(p.id)
      return el('label', 'pick', box, el('span', '', p.name))
    })
  )
}

const autosave = () => void saveHelpSettings().catch((e) => fail(e.message))

async function saveHelpSettings() {
  // Something typed and not yet added counts.
  addCapability()
  // Nobody ticked would mean nobody can ask: said, not saved.
  if ($('help-some').checked && !$('help-askers').querySelector('input:checked')) return void ($('help-saved').textContent = 'Pick at least one person.')
  $('help-saved').textContent = ''
  await helpDo('settings', {
    capabilities,
    // Everyone also means people who join later.
    askers: $('help-some').checked ? [...$('help-askers').querySelectorAll('input')].filter((b) => b.checked).map((b) => b.value) : null,
    reads: $('help-reads').checked,
    prompts: $('help-prompts').checked
  })
  fillHelpSettings()
  $('help-saved').textContent = 'Saved'
}

/** Rows the person opened or closed, so a refresh does not undo it. */
const rows = new Map()

/** One request as a row you can scan, opening to what exactly, where it stands, and what you can do about it. */
function helpCard({ who, name = who, says, status: [tone, status], r, text, full }, ...body) {
  const days = Math.ceil((new Date(r.expiresAt) - Date.now()) / 86_400_000)
  const due = days <= 0 ? 'Expired' : days === 1 ? 'Expires today' : `Expires in ${days} days`
  const head = el('summary', 'ticket-head', el('span', avatarClass(who), initials(who)),
    el('span', 'ticket-who', el('span', '', el('strong', '', name), ' ', el('small', '', says)), text && el('small', 'preview', text)),
    chip(tone, '', status), el('time', '', ['Report sent', 'Answered', 'Cancelled'].includes(status) ? '' : due), el('span', 'chev', '›'))
  const chips = el('span', 'chips quiet', ...r.tags.map((t) => chip('blue', '', t)), chip('gray', '', repoName(r.repo)))
  const card = el('article', `ticket ${tone}`, el('details', '', head, el('div', 'ticket-body', chips, text && words(text, full, r.id), ...body.filter(Boolean))))
  card.dataset.id = r.id
  return card
}

/** Which long texts the person opened, so a refresh does not fold them again. */
const unfolded = new Set()

/** Exactly what was written. Before an approval all of it shows; otherwise a long one folds until asked. */
function words(text, full, id) {
  const pre = el('pre', 'exact', text)
  if (full || (text.length < 140 && text.split('\n').length < 4)) return pre
  const key = `${id} ${text}`
  const more = el('button', 'more')
  more.type = 'button'
  const set = (open) => {
    unfolded[open ? 'add' : 'delete'](key)
    pre.classList.toggle('folded', !open)
    more.textContent = open ? 'Show less' : 'Show all'
  }
  set(unfolded.has(key))
  more.addEventListener('click', () => set(pre.classList.contains('folded')))
  return el('div', 'words', pre, more)
}

/** A sentence to paste to your agent, for the steps only it can take. */
function tell(text) {
  const copy = el('button', '', 'Copy')
  copy.type = 'button'
  copy.addEventListener('click', () => void navigator.clipboard?.writeText(text).then(() => (copy.textContent = 'Copied'), () => {}))
  return el('div', 'tell', el('small', 'muted', 'Tell your agent:'), el('div', 'copy', el('code', '', text), copy))
}

const note = (text) => el('p', 'muted', text)

/** Offering yourself: only a name and how sure you are reach the asker. */
function offering(r) {
  const sure = el('select', '', ...['high', 'medium', 'low'].map((v) => {
    const option = el('option', '', `${v} confidence`)
    option.value = v
    return option
  }))
  sure.value = 'medium'
  sure.setAttribute('aria-label', 'How sure are you')
  return el('div', 'row', action('Offer to help', 'primary', () => helpDo('offer', { id: r.id, confidence: sure.value })), sure)
}

function toHelpCard(r) {
  const stop = () => helpDo('cancel', { id: r.id })
  // A written report is lost by declining, so that asks twice.
  const decline = r.state === 'drafted' ? confirmed('Discard report', stop) : action(r.state === 'open' ? 'Not for me' : 'Decline', '', stop)
  const card = (says, status, text, full, ...body) => helpCard({ who: r.from, says, status, r, text, full }, ...body)
  if (r.state === 'chosen')
    return card('asks for your help', ['amber', 'Needs your approval'], r.need, true, note('Approving lets your agent do this, on your account and with your tools. It sends nothing back without asking you again.'),
      el('div', 'row', action('Approve', 'primary', () => helpDo('approve', { id: r.id, what: 'task', hash: r.hash })), decline))
  if (r.state === 'drafted')
    return card('is waiting for your report', ['amber', 'Check your report'], r.need, false, el('small', 'muted', 'Your report'), words(r.report, true, r.id), note(`Approving sends this text to ${r.from}.`),
      el('div', 'row', action('Send report', 'primary', () => helpDo('approve', { id: r.id, what: 'report', hash: r.reportHash })), decline))
  const [status, next] = {
    approved: [['green', 'Approved'], tell(`Do the help I approved for ${r.from}: help_task ${r.id}, in a subagent.`)],
    sent: [['violet', 'Report sent'], null],
    offered: [['blue', 'You offered'], note(`Waiting for ${r.from} to choose.`)],
    open: [['blue', 'Open'], offering(r)]
  }[r.state] ?? [['blue', 'Open'], null]
  return card('asks the team', status, r.need, false, next, r.state !== 'sent' && el('div', 'row', decline))
}

const OFFER = { offered: ['blue', 'offered'], chosen: ['amber', 'waiting for their approval'], approved: ['green', 'working on it'], sent: ['violet', 'reported'], declined: ['gray', 'declined'], unavailable: ['gray', 'no longer available'] }

function askedCard(r) {
  const answered = r.offers.some((o) => o.state === 'sent')
  const offers = r.offers.map((o) =>
    el('div', 'offer',
      el('div', 'offer-head', el('span', avatarClass(o.name), initials(o.name)), el('strong', '', o.name), chip(OFFER[o.state][0], '', OFFER[o.state][1]), o.confidence && el('small', 'muted', `${o.confidence} confidence`)),
      // Once answered, the page stops suggesting another helper.
      r.state === 'open' && !answered && o.state === 'offered' && action(`Ask ${o.name}`, 'primary', () => helpDo('choose', { id: r.id, member: o.member_id })),
      o.report && words(o.report, false, r.id)))
  // Once answered there is still something to cancel while another chosen helper has not reported.
  const cancel = r.state !== 'closed' && (!answered || r.offers.some((o) => o.state === 'chosen' || o.state === 'approved')) && confirmed('Cancel request', () => helpDo('cancel', { id: r.id }))
  const card = (says, status, full, ...body) => helpCard({ who: me?.name ?? 'You', name: 'You', says, status, r, text: r.need, full }, ...body)
  if (r.state === 'waiting')
    return card('Your agent wants to ask the team', ['amber', 'Needs your approval'], true, note('Teammates with these skills see this text once you approve it.'),
      el('div', 'row', action('Show the team', 'primary', () => helpDo('open', { id: r.id, hash: r.hash })), cancel))
  const live = r.offers.filter((o) => o.state !== 'declined' && o.state !== 'unavailable').length
  const status = r.state === 'closed' ? ['gray', 'Cancelled'] : answered ? ['violet', 'Answered'] : pickable(r) ? ['amber', 'Pick a helper'] : live ? ['green', 'Working'] : r.nobody ? ['gray', 'Nobody can help'] : ['blue', 'Waiting for offers']
  return card('Your request', status, false, ...offers, cancel && el('div', 'row', cancel))
}

/** Offers came in and nobody is chosen yet. */
const pickable = (r) => r.state === 'open' && !!r.offers && r.offers.some((o) => o.state === 'offered') && r.offers.every((o) => o.state === 'offered' || o.state === 'declined' || o.state === 'unavailable')

/** The count beside Help in the menu and in the tab's title. */
const PAGE_TITLE = document.title
function badge(n) {
  document.querySelector('[data-view="help"]').dataset.count = String(n)
  document.title = n ? `(${n}) ${PAGE_TITLE}` : PAGE_TITLE
}

function drawHelp() {
  const changed = !!helpDrawn
  helpDrawn = JSON.stringify(help)
  // What waits for you comes first.
  const waits = (r) => r.state === 'waiting' || r.state === 'chosen' || r.state === 'drafted' || pickable(r) || (!!r.from && (r.state === 'open' || r.state === 'approved'))
  const done = (r) => r.state === 'closed' || r.state === 'sent' || r.offers?.some((o) => o.state === 'sent')
  const group = (r) => (waits(r) ? 'Needs you' : done(r) ? 'Done' : 'In progress')
  const cards = [...help.asked.map((r) => [group(r), askedCard(r)]), ...help.toHelp.map((r) => [group(r), toHelpCard(r)])]
  badge(cards.filter((c) => c[0] === 'Needs you').length)
  const fresh = (help.reported ?? []).filter((r) => r.state === 'new')
  $('help-new').hidden = !fresh.length || !!me?.readOnly
  $('help-new').replaceChildren(
    ...fresh.map((r) => el('div', 'skill', el('span', '', 'Your agent can also help with ', el('strong', '', r.tag)), el('div', 'row', action('Offer', 'primary', () => helpDo('skill', { tag: r.tag, state: 'offered' })), action('Hide', '', () => helpDo('skill', { tag: r.tag, state: 'never' }))))))
  const start = el('button', 'primary', 'Choose what you help with')
  start.type = 'button'
  start.addEventListener('click', () => void show('account').catch((e) => fail(e.message)))
  $('help-mine').replaceChildren(
    ...(!cards.length ? [el('div', 'panel start', el('h2', '', 'No requests yet'), !me?.readOnly && el('p', 'muted', 'To get help, tell your agent: “Ask the team to help with…”. To give help, choose what you can do.'), !me?.readOnly && start)] : ['Needs you', 'In progress', 'Done'].map((name) => {
      const these = cards.filter((c) => c[0] === name).map((c) => c[1])
      for (const card of these) {
        const details = card.querySelector('details')
        // What waits for you starts open.
        details.open = rows.get(card.dataset.id) ?? name === 'Needs you'
        card.querySelector('summary').addEventListener('click', () => rows.set(card.dataset.id, !details.open))
      }
      return these.length ? el('section', '', el('h2', '', name, el('span', 'count', String(these.length))), el('div', 'panel help-rows', ...these)) : null
    }).filter(Boolean))
  )
  if (cards.length) $('help-mine').prepend(tell('Ask the team to help with…'))
  $('help-status').textContent = helpStatus()
  $('apps-panel').hidden = !help.apps?.length
  $('apps').replaceChildren(...(help.apps ?? []).map((a) => el('div', 'row passkey', el('span', '', `${a.name} · allowed ${when(a.createdAt)}`), confirmed('Remove', () => helpDo('app/remove', { id: a.id })))))
  // Cards that moved or changed under the pointer cannot be approved by a click already on its way.
  if (!changed) return
  const buttons = [...$('help-mine').querySelectorAll('button.primary')]
  for (const b of buttons) b.disabled = true
  setTimeout(() => buttons.forEach((b) => (b.disabled = false)), 1500)
}

// Passkeys: only where the server has its own members, and the browser can.
const passkeysHere = () => !!window.passkeys?.here() && !document.body.hasAttribute('data-browser-signin') && !me?.hostMembers

async function loadPasskeys() {
  $('passkeys-panel').hidden = !passkeysHere()
  if (!passkeysHere()) return
  const mine = await api('v1/web/passkeys')
  $('passkeys').replaceChildren(
    ...mine.map((k) =>
      el('div', 'row passkey', el('span', '', `${k.name} · ${k.site} · added ${when(k.createdAt)}`), confirmed('Remove', async () => {
        await api('v1/web/passkeys/remove', 'POST', { id: k.id })
        await loadPasskeys()
      }))
    )
  )
}

async function addPasskey() {
  $('passkey-added').textContent = ''
  const options = await api('v1/web/passkeys/options', 'POST', {})
  const made = await window.passkeys.create(options, `${me.name} · ${me.team}`)
  await api('v1/web/passkeys', 'POST', { ...made, name: navigator.platform || 'Passkey' })
  $('passkey-added').textContent = 'Added'
  await loadPasskeys()
}

async function signInWithPasskey() {
  const { challenge, rpId } = await send('v1/web/passkeys/challenge', 'POST', null, {})
  const pair = await send('v1/web/passkeys/signin', 'POST', null, await window.passkeys.get(challenge, rpId))
  kind = pair.kind
  sessionStorage.setItem(key('kind'), kind)
  keep(pair)
  await start()
}

// Several teams on one server. The server's owner moves between their consoles without typing the admin code again.
const ownerToken = () => sessionStorage.getItem('board')

/** The owner's token, renewed if its hour ran out while they were on another team's page. */
async function asOwner(path, body) {
  try {
    return await send(path, 'POST', ownerToken(), body)
  } catch (e) {
    const refreshToken = sessionStorage.getItem('refresh')
    if (e.status !== 401 || !refreshToken) throw e
    const pair = await send(`${ROOT}v1/session/refresh`, 'POST', null, { refreshToken })
    sessionStorage.setItem('board', pair.token)
    if (pair.refreshToken) sessionStorage.setItem('refresh', pair.refreshToken)
    return send(path, 'POST', pair.token, body)
  }
}

function endOtherTeams() {
  const slugs = ['', ...JSON.parse(sessionStorage.getItem('teams') || '[]').map((t) => t.slug).filter(Boolean)]
  for (const k of Object.keys(sessionStorage)) if (k.endsWith(':board')) slugs.push(k.slice(0, -':board'.length))
  for (const slug of new Set(slugs)) {
    if (slug === SLUG) continue
    const at = slug ? `${slug}:` : ''
    const held = sessionStorage.getItem(`${at}board`)
    if (held) void send(`${ROOT}${slug ? `t/${slug}/` : ''}v1/session`, 'DELETE', held).catch(() => {})
    for (const name of ['board', 'refresh', 'kind']) sessionStorage.removeItem(at + name)
    sessionStorage.setItem(`${at}signed-out`, '1')
  }
  sessionStorage.removeItem('teams')
}

async function enterTeam(slug, ticket) {
  // The name goes into the address: only what the server accepts as one.
  if (slug && !/^[a-z][a-z0-9-]{1,30}$/.test(slug)) return
  if (slug) {
    const pair = await asOwner(`${ROOT}v1/server/teams/enter`, { slug })
    sessionStorage.setItem(`${slug}:board`, pair.token)
    sessionStorage.setItem(`${slug}:refresh`, pair.refreshToken)
    sessionStorage.setItem(`${slug}:kind`, pair.kind)
  }
  const at = ticket ? `#ticket=${encodeURIComponent(ticket)}` : ''
  if (slug === SLUG) {
    await show('board')
    const t = data.tickets.find((x) => x.ticket === ticket)
    if (t) await openSheet(t)
    return
  }
  location.assign(`${ROOT}${slug ? `t/${encodeURIComponent(slug)}/` : ''}board${at}`)
}

/** The team menu, and the server's own page: only for its owner, on a server that holds several teams. */
async function loadTeams() {
  let list = null
  if (!SLUG && me.owner) {
    const server = await api('v1/server').catch(() => null)
    if (server?.teams) {
      list = [{ slug: '', name: me.team ?? 'First team' }, ...server.teams.filter((t) => !t.closed).map((t) => ({ slug: t.slug, name: t.name }))]
      // Names only, so a further team's console can offer the same menu.
      sessionStorage.setItem('teams', JSON.stringify(list))
    }
  } else if (SLUG && me.owner) list = JSON.parse(sessionStorage.getItem('teams') || 'null')
  document.querySelector('[data-view="server"]').hidden = document.querySelector('[data-view="teams"]').hidden = $('server-title').hidden = !list
  $('team-switch').hidden = !list || list.length < 2
  $('team-switch').replaceChildren(
    ...(list ?? []).map((t) => {
      const option = el('option', '', t.name)
      option.value = t.slug
      option.selected = t.slug === SLUG
      return option
    })
  )
}

async function show(next) {
  if (next !== view) history.replaceState(null, '', next === 'board' ? location.pathname : `#${next}`)
  view = next
  repo = ''
  draw()
  if (next === 'lessons') await loadLessons()
  else if (next === 'people') await loadMembers()
  else if (next === 'help') {
    helpDrawn = ''
    return loadHelp(true)
  } else if (next === 'teams') return loadOverview()
  else if (next === 'account') {
    $('notify-new').hidden = true
    $('notify-token').textContent = ''
    $('notify-panel').hidden = !me.features?.includes('help')
    $('help-settings').hidden = !me.features?.includes('help')
    $('help-saved').textContent = ''
    await loadPasskeys()
    if (me.features?.includes('help')) await loadHelp(true)
  }
  else if (next === 'settings' || next === 'server') {
    refused()
    drawSettings()
    try {
      await loadSettings()
    } catch (e) {
      $('settings-loading').hidden = true
      return refused(e.message)
    }
    // Filled here and after a save, not on each refresh, so a number being typed stays.
    drawSettings(true)
    return
  } else return
  draw()
}

function draw() {
  const list = shown()
  const filtered = !!(repo || mine || $('search').value.trim())
  const focused = document.activeElement?.dataset?.ticket
  const focusedRepo = document.activeElement?.dataset?.repo
  // Where the host decides who is in the team there are no invite codes, and so nothing to connect with here.
  document.querySelector('[data-view="connect"]').hidden = !!data.hostMembers
  drawRepos()
  drawTotals()
  $('mine').setAttribute('aria-pressed', String(mine))
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === view))
  for (const name of Object.keys(TITLES)) $(`view-${name}`).hidden = view !== name
  $('title').textContent = TITLES[view]
  $('crumb').textContent = view === 'teams' || view === 'server' ? 'Server' : `Teams / ${data.team}`
  $('subtitle').textContent = subtitle()
  // Search and the repository list belong to the board and the lessons.
  const searches = view === 'board' || view === 'lessons'
  $('search').parentElement.hidden = !searches
  $('search').placeholder = view === 'lessons' ? 'Search lessons' : 'Search tickets'
  $('mine').hidden = view !== 'board'
  $('repos-title').hidden = $('repos').hidden = !searches
  if (view === 'lessons') drawLessons()
  if (view === 'people') drawPeople()

  const columns = COLUMNS.map((c) => ({ ...c, tickets: list.filter((t) => t.column === c.id) }))
  $('tiles').replaceChildren(...columns.slice(0, 4).map((c) => el('div', `tile ${c.tone} ${c.tickets.length ? 'some' : ''}`, el('b', '', String(c.tickets.length)), el('strong', '', c.name), el('small', '', c.hint))))
  drawFaces()
  for (const b of document.querySelectorAll('[data-layout]')) b.setAttribute('aria-pressed', String(b.dataset.layout === layout))
  $('list').hidden = layout !== 'list' || !list.length
  if (layout === 'list') drawList(list)
  $('columns').hidden = layout !== 'board' || !list.length
  $('empty').hidden = !!list.length
  if (!list.length) $('empty').replaceChildren(...empty(filtered && !!data.tickets.length))
  // "No one on it" is shown only when it holds something.
  $('columns').replaceChildren(
    ...columns
      .filter((c) => c.id !== 'idle' || c.tickets.length)
      .map((c) => {
        const s = el('section', `column ${c.tone}`, el('h2', '', icon(c.icon), c.name, el('span', 'count', String(c.tickets.length))), ...(c.tickets.length ? c.tickets.map(card) : [el('p', '', c.none)]))
        s.setAttribute('aria-label', c.name)
        return s
      })
  )
  // A refresh must not take the keyboard away from where it was.
  if (focused) document.querySelector(`[data-ticket="${CSS.escape(focused)}"]`)?.focus()
  else if (focusedRepo !== undefined) document.querySelector(`[data-repo="${CSS.escape(focusedRepo)}"]`)?.focus()
}

async function load() {
  if (refreshToken && !me) {
    me = await api('v1/whoami')
    for (const name of ['lessons', 'people']) document.querySelector(`[data-view="${name}"]`).hidden = name === 'people' && (!admin() || !!me.hostMembers)
    document.querySelector('[data-view="settings"]').hidden = !admin()
    document.querySelector('[data-view="help"]').hidden = !me.features?.includes('help')
    document.querySelector('[data-view="account"]').hidden = !me.features?.includes('help')
    await loadTeams()
    if (location.pathname.endsWith('/review')) view = 'lessons'
    await loadLessons()
    drawn = ''
  }
  // Help's own failure must not stop the board.
  if (me?.features?.includes('help')) await loadHelp().catch((e) => view === 'help' && fail(e.message))
  if (view === 'teams') await loadOverview()
  const next = await api('v1/board')
  data = next
  $('signin').hidden = true
  $('app').hidden = false
  fail()
  $('team').textContent = data.team || 'Team board'
  $('who').textContent = data.you
  $('avatar').className = avatarClass(data.you)
  $('avatar').textContent = initials(data.you)
  // Redraw only when something changed, so nothing jumps under the pointer every few seconds.
  const text = JSON.stringify(next)
  if (text !== drawn) {
    drawn = text
    draw()
  }
  await goWhereAsked()
}

/** A reload, or a link from the all-teams view, lands where the address says. */
let asked = location.hash.startsWith('#code=') ? '' : location.hash.slice(1)
async function goWhereAsked() {
  const at = asked
  asked = ''
  if (at.startsWith('approve=')) await askAboutApp(new URLSearchParams(at))
  else if (at.startsWith('ticket=')) {
    // The address is anyone's to write: compared encoded, so a broken one simply matches nothing.
    const t = data.tickets.find((x) => encodeURIComponent(x.ticket) === at.slice(7))
    if (t) await openSheet(t)
  } else if (at && at !== 'board' && document.querySelector(`[data-view="${CSS.escape(at)}"]:not([hidden])`)) await show(at)
}

/** The app asks to approve. The code is the start of what it sent, to compare with what the app itself shows. */
let appAsking
async function askAboutApp(at) {
  const hash = at.get('approve')
  if (!/^[0-9a-f]{64}$/.test(hash)) return
  await show('account')
  appAsking = { hash, name: (at.get('name') || 'this computer').slice(0, 60) }
  $('app-code').textContent = hash.slice(0, 16).toUpperCase().replace(/(.{4})(?!$)/g, '$1-')
  $('app-name').textContent = appAsking.name
  $('app-ask').hidden = false
}
function answerApp(allow) {
  const asking = appAsking
  appAsking = undefined
  $('app-ask').hidden = true
  if (allow && asking) void helpDo('app', asking).catch((e) => fail(e.message))
}

const THEMES = ['system', 'dark', 'light']
function applyTheme(theme) {
  const system = window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  document.documentElement.dataset.theme = theme === 'system' ? system : theme
  const label = `Appearance: ${theme === 'system' ? 'follows your system' : theme}`
  $('theme').title = label
  $('theme').setAttribute('aria-label', label)
}
let theme = THEMES.includes(localStorage.getItem('theme')) ? localStorage.getItem('theme') : 'system'

async function start() {
  // The app opens the board with a one-time code after #: it is never sent to a server log, and is removed at once.
  const code = new URLSearchParams(location.hash.slice(1)).get('code')
  if (code) history.replaceState(null, '', location.pathname)
  try {
    if (code) await signInFromLink(code)
    if (!token) return showSignIn()
    if (!data) {
      $('app').hidden = false
      $('signin').hidden = true
      $('tiles').replaceChildren(...[0, 1, 2, 3].map(() => el('div', 'skeleton')))
    }
  } catch (e) {
    return showSignIn(e.status === 401 ? SIGNED_OUT : e.message)
  }
  clearInterval(timer)
  timer = setInterval(() => document.hidden || refresh(), 15_000)
  await refresh()
}

/** A server that cannot be reached keeps the session: only its refusal signs you out. */
function refresh() {
  return load().catch((e) => {
    if (e.status === 401) return showSignIn(SIGNED_OUT)
    if (!data) $('tiles').replaceChildren()
    fail(e.message)
  })
}

applyTheme(theme)
window.matchMedia?.('(prefers-color-scheme: light)').addEventListener('change', () => applyTheme(theme))
for (const [name, glyph] of [['board', 'board'], ['lessons', 'lesson'], ['help', 'helping'], ['people', 'people'], ['tokens', 'tokens'], ['settings', 'settings'], ['connect', 'link'], ['account', 'people'], ['server', 'settings'], ['teams', 'board']]) document.querySelector(`[data-view="${name}"]`).append(icon(glyph), el('span', '', TITLES[name]))
$('passkey-signin').hidden = !passkeysHere()
$('passkey-signin').addEventListener('click', () => void signInWithPasskey().catch((e) => showSignIn(e.name === 'NotAllowedError' ? '' : e.message)))
$('add-passkey').addEventListener('click', () => void addPasskey().catch((e) => e.name !== 'NotAllowedError' && fail(e.message)))
for (const b of document.querySelectorAll('[data-layout]'))
  b.addEventListener('click', () => {
    layout = b.dataset.layout
    if (data) draw()
  })
/** A button that says what will stop working first, and acts on the second press. */
function twice(id, warn, run) {
  $(id).addEventListener('click', () => {
    if (help?.notify && $(id).textContent !== warn) return void ($(id).textContent = warn)
    void run().catch((e) => fail(e.message))
  })
}
twice('notify-on', 'The old token stops: sure?', newNotifyToken)
twice('notify-off', 'Notifications stop: sure?', async () => {
  await helpDo('notify/off', {})
  $('notify-new').hidden = true
  $('notify-off').textContent = 'Turn off'
  drawReported()
})
$('team-switch').addEventListener('change', () => void enterTeam($('team-switch').value).catch((e) => fail(e.message)))
$('app-yes').addEventListener('click', () => answerApp(true))
$('app-no').addEventListener('click', () => answerApp(false))
$('help-change').addEventListener('click', () => void show('account').catch((e) => fail(e.message)))
$('help-add-button').addEventListener('click', () => (addCapability(), autosave()))
for (const id of ['help-everyone', 'help-some', 'help-askers', 'help-reads', 'help-prompts']) $(id).addEventListener('change', autosave)
$('help-add').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return
  e.preventDefault()
  addCapability()
  autosave()
})
for (const id of ['help-everyone', 'help-some']) $(id).addEventListener('change', () => ($('help-askers').hidden = !$('help-some').checked))
$('help-settings').addEventListener('submit', (e) => {
  e.preventDefault()
  fail()
  void saveHelpSettings().catch((err) => fail(err.message))
})
$('add-repo').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (await set('v1/repos', { pattern: $('repo-pattern').value.trim() })) $('repo-pattern').value = ''
})
$('review-by').addEventListener('change', () => void set('v1/settings/review', { reviewBy: $('review-by').value }))
$('personal-data').addEventListener('change', () => void set('v1/settings/review', { personalData: $('personal-data').value }))
$('second-person').addEventListener('change', () => void set('v1/settings/review', { secondPerson: $('second-person').checked }))
$('add-team').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (await set('v1/server/teams', { slug: $('team-slug').value.trim(), name: $('team-name').value.trim() })) $('add-team').reset()
})
$('server-settings').addEventListener('input', () => (($('server-saved').textContent = ''), serverChanged()))
$('server-settings').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!sureForAll && !$('server-warning').hidden) {
    sureForAll = true
    $('save-server').textContent = 'Delete older activity: sure?'
    return
  }
  if (await set('v1/server/settings', serverChange())) $('server-saved').textContent = 'Saved.'
})
$('limits').addEventListener('input', () => (($('limits-saved').textContent = ''), limitsChanged()))
$('limits').addEventListener('submit', async (e) => {
  e.preventDefault()
  refused()
  if (sureToDelete === false && $('history-warning').hidden === false) {
    sureToDelete = true
    $('save-limits').textContent = 'Delete older activity: sure?'
    return
  }
  // A refusal leaves what was typed in the boxes, to correct.
  try {
    await api('v1/settings/limits', 'POST', limitsChange())
    await loadSettings()
    drawSettings(true)
    $('limits-saved').textContent = 'Saved.'
  } catch (error) {
    refused(error.message)
  }
})
$('invite').addEventListener('submit', async (e) => {
  e.preventDefault()
  const name = $('invitee').value.trim()
  fail()
  try {
    showCode(name, await api('v1/members', 'POST', { name }))
    $('invitee').value = ''
    await loadMembers()
    draw()
  } catch (error) {
    fail(error.message)
  }
})
for (const b of document.querySelectorAll('[data-kind]')) b.addEventListener('click', () => ((lessonKind = b.dataset.kind), (repo = ''), draw()))
$('mine').append(icon('person'), 'Only mine')
$('theme').append(icon('appearance', 16))
$('out').append(icon('leave', 16))
$('close').append(icon('close', 16))

$('signin').addEventListener('submit', async (e) => {
  e.preventDefault()
  if (document.body.dataset.browserSignin !== undefined) {
    sessionStorage.removeItem(key('signed-out'))
    await signInFromHost()
    if (token) await start()
    else showSignIn('Sign in to your team’s service in this browser first, then press Sign in.')
    return
  }
  try {
    await signIn(tokenFrom($('code').value))
    $('code').value = ''
    await start()
  } catch (error) {
    showSignIn(error.status === 401 ? 'That code or token was not accepted.' : error.message)
  }
})
$('out').addEventListener('click', () => {
  if (refreshToken) void api('v1/session', 'DELETE').catch(() => {})
  endOtherTeams()
  // Otherwise a browser the host knows would sign straight back in.
  sessionStorage.setItem(key('signed-out'), '1')
  showSignIn()
})
$('theme').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
  localStorage.setItem('theme', theme)
  applyTheme(theme)
})
for (const b of document.querySelectorAll('[data-view]'))
  b.addEventListener('click', () => {
    if (!data) return
    // Those two are the server's: from another team's page they are on the first one.
    if (SLUG && (b.dataset.view === 'teams' || b.dataset.view === 'server')) return location.assign(`${ROOT}board#${b.dataset.view}`)
    void show(b.dataset.view).catch((e) => fail(e.message))
  })
$('mine').addEventListener('click', () => data && ((mine = !mine), draw()))
$('search').addEventListener('input', () => data && ((view = view === 'lessons' ? 'lessons' : 'board'), draw()))
$('close').addEventListener('click', () => $('sheet').close())
// A click beside the sheet closes it, as Escape does.
$('sheet').addEventListener('click', (e) => e.target === $('sheet') && e.offsetX < 0 && $('sheet').close())
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && data && !$('sheet').open && document.activeElement?.tagName !== 'INPUT') {
    e.preventDefault()
    $('search').focus()
  }
})
/** The host knows this server's browser users, and this tab has not been signed out. */
function hostSignsIn() {
  return document.body.dataset.browserSignin !== undefined && !sessionStorage.getItem(key('signed-out'))
}

/** Where the host signs browsers in itself, ask it; if it does not know this one, the sign-in form stays. */
async function signInFromHost() {
  if (token || !hostSignsIn()) return
  try {
    const pair = await send('v1/web/session', 'POST')
    kind = pair.kind
    sessionStorage.setItem(key('kind'), kind)
    keep(pair)
  } catch {
    // Not signed in there.
  }
}
// Nor where the host only decides who is in the team: what signs in there is the app's link, or a token.
if (document.body.dataset.hostMembers !== undefined) {
  document.querySelector('#signin .muted').textContent = 'Open the team board from AgentDeck, or paste a token from the service that hosts your team.'
  document.querySelector('label[for="code"]').textContent = $('code').placeholder = 'Token'
}
// There are no invite codes where the host signs people in: the form is one button.
if (document.body.dataset.browserSignin !== undefined) {
  $('code').required = false
  $('code').hidden = true
  document.querySelector('label[for="code"]').hidden = true
  document.querySelector('#signin .muted').hidden = true
}
signInFromHost().then(start)
