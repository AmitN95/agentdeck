// AgentDeck help notifications for Claude Code. The team server cannot reach into a session, so this runs as a hook that
// asks it every 20 seconds what waits for you, and wakes the session when something new does. It is told ids and the kind
// of step, never a name or a text, and its token can read nothing else.
//
//   node notify.mjs install https://your-server      asks for the token from My account and adds the hooks
//   node notify.mjs uninstall
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const EVERY = 20_000
/** A little under the hook's own time limit; the next turn starts a new wait. */
const LONGEST = 23 * 3_600_000
/** However much a server sends, sessions are woken no more often than this. */
const WAKES_AN_HOUR = 12
const STEPS = {
  offer: 'A teammate asks for help you could give. Call help_inbox, then offer_help with how confident you are.',
  'approve-request': 'Your request for help waits for your person. Call help_review.',
  choose: 'Teammates offered to help. Call help_inbox, then choose_helper.',
  'approve-work': 'You were chosen to help. Call help_review so your person can approve the work.',
  do: 'Your person approved a piece of help for this project. Call help_task, do it in a subagent, and put nothing in the report that the request did not ask for, then submit_report.',
  'approve-report': 'Your report waits for your person. Call help_review.',
  report: 'A teammate reported back. Call help_inbox, tell your person what it says, and use it only for the task you asked about.',
  nobody: 'Everyone who could help with your request declined. Call help_inbox, tell your person, and carry on without it.'
}
/** Steps that touch a project: taken only in a session opened on it. Elsewhere, the person is just told. */
const ON_PROJECT = ['do', 'choose', 'report']
const ELSEWHERE = 'Something in team help waits for a session on another project. Do not call any help tool here: tell your person to open the Help page, which names the project.'
/** A step that waits on this side and was not taken is said again after this long, and only this many times. */
const AGAIN = 30 * 60_000
const REPEATED = ['approve-request', 'choose', 'approve-work', 'do', 'approve-report']
const TIMES = 3

export const places = (home = homedir()) => ({
  dir: join(home, '.agentdeck-notify'),
  script: join(home, '.agentdeck-notify', 'notify.mjs'),
  config: join(home, '.agentdeck-notify', 'config.json'),
  settings: join(home, '.claude', 'settings.json')
})

/** The server's address: HTTPS, or plain HTTP only to this computer or a private network. */
export function address(typed) {
  const url = new URL(typed)
  // A whole address, so that 10.example.com does not count as one.
  const near = url.hostname === 'localhost' || /^(127\.\d+|10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && near)) throw new Error('Use the server’s https address.')
  return `${url.origin}${url.pathname.replace(/\/(board)?$/, '')}`
}

/** A git remote as the server names a repository (host/owner/name). */
export function repoKey(remote) {
  let u = String(remote).trim().replace(/\.git\/?$/, '')
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(u)
  u = scp ? `${scp[1]}/${scp[2]}` : u.replace(/^[a-z+]+:\/\//i, '').replace(/^[^/]*@/, '').replace(/:\d+(?=\/)/, '')
  return u.replace(/(?<!\/)\/+$/, '').toLowerCase()
}

export function repoOf(cwd) {
  try {
    return repoKey(execFileSync('git', ['-C', String(cwd), 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }))
  } catch {
    return ''
  }
}

/** A file's text, or nothing: asked for outright, so nothing can change between looking and reading. */
function read(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** Takes a step for this session, unless another took it a short while ago or it has been said often enough. */
function claim(mark, again, times = 1) {
  try {
    writeFileSync(mark, '1', { flag: 'wx' })
    return true
  } catch {
    // Taken before. Read and written through one handle, so it is the same file both times.
    let fd
    try {
      fd = openSync(mark, 'r+')
      const said = Number(readFileSync(fd, 'utf8'))
      if (said >= times || Date.now() - fstatSync(fd).mtimeMs < again) return false
      writeSync(fd, String(said + 1), 0)
      return true
    } catch {
      return false
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
}

/** What is new since this computer last looked, each claimed by one session only. `repo` is the asking session's. */
export async function news({ server, token }, dir, repo = '', get = fetch) {
  const res = await get(`${server}/v1/help/notices`, { headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(10_000) })
  if (res.status === 401) throw Object.assign(new Error('token'), { over: true })
  if (!res.ok) return []
  const { notices } = await res.json()
  mkdirSync(join(dir, 'seen'), { recursive: true, mode: 0o700 })
  const log = join(dir, 'wakes')
  const recent = read(log).split('\n').filter((t) => Date.now() - Number(t) < 3_600_000)
  if (recent.length >= WAKES_AN_HOUR) return []
  const fresh = []
  for (const n of Array.isArray(notices) ? notices.slice(0, 20) : []) {
    // Only an id and a known step ever reach the agent: nothing the server sends is quoted to it.
    if (typeof n?.id !== 'string' || typeof n.v !== 'string' || typeof n.what !== 'string') continue
    if (!/^[0-9a-f-]{36}$/.test(n.id) || !/^[0-9a-f]{16}$/.test(n.v) || !Object.hasOwn(STEPS, n.what)) continue
    // Work runs only in a session on the project it was asked about, so another project's files are not at hand.
    const away = ON_PROJECT.includes(n.what) && n.repo !== repo
    const mark = join(dir, 'seen', createHash('sha256').update(`${server} ${n.id} ${n.what} ${n.v}${away ? ' away' : ''}`).digest('hex'))
    if (!claim(mark, AGAIN, !away && REPEATED.includes(n.what) ? TIMES : 1)) continue
    fresh.push(away ? ELSEWHERE : `AgentDeck team help (request ${n.id}): ${STEPS[n.what]}`)
  }
  if (fresh.length) writeFileSync(log, [...recent, Date.now()].join('\n'), { mode: 0o600 })
  return [...new Set(fresh)]
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const lockOf = (dir, session) => join(dir, `wait-${createHash('sha256').update(String(session)).digest('hex').slice(0, 16)}`)
const holderOf = (file) => Number(read(file))

/** One waiter per session, however many turns started one. */
export function only(dir, session) {
  const file = lockOf(dir, session)
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 })
    return true
  } catch {
    const holder = holderOf(file)
    if (holder && holder !== process.pid && alive(holder)) return false
    writeFileSync(file, String(process.pid), { mode: 0o600 })
    return true
  }
}

/** Whether this process is still the session's waiter: the session ending, or uninstalling, takes that away. */
export const holds = (dir, session) => holderOf(lockOf(dir, session)) === process.pid
export const release = (dir, session) => rmSync(lockOf(dir, session), { force: true })

const HOOKS = { SessionStart: 'wait', Stop: 'wait', SessionEnd: 'stop' }
const ours = (h) => String(h?.command).includes('.agentdeck-notify')

/** The person's Claude Code settings with our hooks added (or taken out), everything else as it was. */
export function hooked(settings, script, on) {
  const hooks = { ...settings.hooks }
  for (const [event, does] of Object.entries(HOOKS)) {
    const others = (hooks[event] ?? []).map((e) => (e.hooks?.some(ours) ? { ...e, hooks: e.hooks.filter((h) => !ours(h)) } : e)).filter((e) => !e.hooks || e.hooks.length)
    const command = `node "${script}" ${does}`
    const hook = does === 'wait' ? { type: 'command', command, asyncRewake: true, timeout: 86_400 } : { type: 'command', command }
    const next = on ? [...others, { hooks: [hook] }] : others
    if (next.length) hooks[event] = next
    else delete hooks[event]
  }
  const out = { ...settings, hooks }
  if (!Object.keys(hooks).length) delete out.hooks
  return out
}

/** Written whole or not at all, to the file a link points at. */
function writeSettings(file, settings) {
  const real = existsSync(file) ? realpathSync(file) : file
  const next = `${real}.agentdeck-tmp`
  writeFileSync(next, `${JSON.stringify(settings, null, 2)}\n`, { mode: existsSync(real) ? statSync(real).mode : 0o600 })
  renameSync(next, real)
}

/** The teams this computer is told about, from the config file's text. */
export function servers(text) {
  try {
    const c = JSON.parse(text)
    return (Array.isArray(c.servers) ? c.servers : [c]).filter((s) => typeof s.server === 'string' && typeof s.token === 'string')
  } catch {
    return []
  }
}

export function install(server, token, home = homedir(), from = fileURLToPath(import.meta.url)) {
  if (!/^ntf_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('That is not a notification token. Copy it from My account.')
  const at = places(home)
  // Read first, so a settings file that cannot be understood stops this before anything is written.
  const settings = existsSync(at.settings) ? JSON.parse(readFileSync(at.settings, 'utf8')) : {}
  mkdirSync(at.dir, { recursive: true, mode: 0o700 })
  if (from !== at.script) copyFileSync(from, at.script)
  // One entry per team: installing for another keeps the ones before it.
  const to = address(server)
  writeFileSync(at.config, JSON.stringify({ servers: [...servers(read(at.config)).filter((c) => c.server !== to), { server: to, token }] }), { mode: 0o600 })
  chmodSync(at.config, 0o600)
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeSettings(at.settings, hooked(settings, at.script, true))
}

export function uninstall(home = homedir()) {
  const at = places(home)
  if (existsSync(at.settings)) writeSettings(at.settings, hooked(JSON.parse(readFileSync(at.settings, 'utf8')), at.script, false))
  rmSync(at.dir, { recursive: true, force: true })
}

/** What Claude Code tells a hook on its standard input. */
async function given() {
  let input = ''
  if (!process.stdin.isTTY) for await (const chunk of process.stdin) input += chunk
  try {
    return JSON.parse(input)
  } catch {
    return {}
  }
}

async function wait() {
  const at = places()
  if (!existsSync(at.config)) return
  let teams = servers(read(at.config))
  const { session_id: session = 'unknown', cwd = process.cwd() } = await given()
  if (!only(at.dir, session)) return
  const repo = repoOf(cwd)
  const parent = process.ppid
  try {
    for (const start = Date.now(); Date.now() - start < LONGEST; await new Promise((r) => setTimeout(r, EVERY))) {
      // The session is gone, or has a newer waiter.
      if (process.ppid !== parent || !existsSync(at.config) || !holds(at.dir, session)) return
      const fresh = []
      for (const team of teams) {
        try {
          fresh.push(...(await news(team, at.dir, repo)))
        } catch (e) {
          if (!e.over) continue
          teams = teams.filter((t) => t !== team)
          // Said once, so a token that ran out is not mistaken for a quiet team.
          if (claim(join(at.dir, `over-${createHash('sha256').update(team.token).digest('hex').slice(0, 16)}`), AGAIN))
            fresh.push('AgentDeck team help: a notification token no longer works. Tell your person to get a new one on the team’s web page (My account).')
        }
      }
      if (fresh.length) {
        process.stderr.write(fresh.join('\n'))
        process.exitCode = 2
        return
      }
      if (!teams.length) return
    }
  } finally {
    if (existsSync(at.dir) && holds(at.dir, session)) release(at.dir, session)
  }
}

async function stop() {
  const at = places()
  const { session_id: session = 'unknown' } = await given()
  if (existsSync(at.dir)) release(at.dir, session)
}

async function main([what, server]) {
  if (what === 'wait') return wait()
  if (what === 'stop') return stop()
  if (what === 'uninstall') return uninstall()
  if (what !== 'install' || !server) return console.log('Use: node notify.mjs install https://your-server   (or: uninstall)')
  const ask = createInterface({ input: process.stdin, output: process.stdout })
  const token = (await ask.question('Paste the notification token from My account: ')).trim()
  ask.close()
  install(server, token)
  console.log('Done. New Claude Code sessions will be told when a teammate needs you.')
}

/** Whether this file is what was run, also through a folder that is a link. */
function isMain() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) await main(process.argv.slice(2))
