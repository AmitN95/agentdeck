// AgentDeck help notifications for Claude Code. The team server cannot reach into a session, so this runs as a hook that
// asks it every 20 seconds what waits for you, and wakes the session when something new does. It is told ids and the kind
// of step, never a name or a text, and its token can read nothing else.
//
//   node notify.mjs install https://your-server      asks for the token from My account and adds the hooks
//   node notify.mjs uninstall
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const EVERY = 20_000
/** A little under the hook's own time limit; the next turn starts a new wait. */
const LONGEST = 23 * 3_600_000
const STEPS = {
  offer: 'A teammate asks for help you could give. Call help_inbox, then offer_help with how confident you are.',
  'approve-request': 'Your request for help waits for your person. Call help_review.',
  choose: 'Teammates offered to help. Call help_inbox, then choose_helper.',
  'approve-work': 'You were chosen to help. Call help_review so your person can approve the work.',
  do: 'Your person approved a piece of help. Call help_task and do it in a subagent, then submit_report.',
  'approve-report': 'Your report waits for your person. Call help_review.',
  report: 'A teammate reported back. Call help_inbox and carry on with their answer.'
}

export const places = (home = homedir()) => ({
  dir: join(home, '.agentdeck-notify'),
  script: join(home, '.agentdeck-notify', 'notify.mjs'),
  config: join(home, '.agentdeck-notify', 'config.json'),
  settings: join(home, '.claude', 'settings.json')
})

/** The server's address: HTTPS, or plain HTTP only to this computer or a private network. */
export function address(typed) {
  const url = new URL(typed)
  const near = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && near)) throw new Error('Use the server’s https address.')
  return `${url.origin}${url.pathname.replace(/\/(board)?$/, '')}`
}

/** What is new since this computer last looked, each claimed by one session only. */
export async function news({ server, token }, dir, get = fetch) {
  const res = await get(`${server}/v1/help/notices`, { headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(10_000) })
  if (res.status === 401) throw Object.assign(new Error('token'), { over: true })
  if (!res.ok) return []
  const { notices } = await res.json()
  mkdirSync(join(dir, 'seen'), { recursive: true, mode: 0o700 })
  const fresh = []
  for (const n of Array.isArray(notices) ? notices.slice(0, 20) : []) {
    // Only an id and a known step ever reach the agent: nothing the server sends is quoted to it.
    if (!/^[0-9a-f-]{36}$/.test(n?.id) || !Object.hasOwn(STEPS, n.what)) continue
    try {
      writeFileSync(join(dir, 'seen', createHash('sha256').update(`${server} ${n.id} ${n.what}`).digest('hex')), '', { flag: 'wx' })
    } catch {
      continue
    }
    fresh.push(`AgentDeck team help (request ${n.id}): ${STEPS[n.what]}`)
  }
  return fresh
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** One waiter per session, however many turns started one. */
export function only(dir, session) {
  const file = join(dir, `wait-${createHash('sha256').update(String(session)).digest('hex').slice(0, 16)}`)
  const holder = existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0
  if (holder && holder !== process.pid && alive(holder)) return false
  writeFileSync(file, String(process.pid), { mode: 0o600 })
  return true
}

const HOOK_EVENTS = ['SessionStart', 'Stop']
const ours = (entry) => entry?.hooks?.some((h) => String(h.command).includes('.agentdeck-notify'))

/** The person's Claude Code settings with our two hooks added (or taken out), everything else as it was. */
export function hooked(settings, script, on) {
  const hooks = { ...settings.hooks }
  for (const event of HOOK_EVENTS) {
    const others = (hooks[event] ?? []).filter((e) => !ours(e))
    const mine = { hooks: [{ type: 'command', command: `node "${script}" wait`, asyncRewake: true, timeout: 86_400 }] }
    const next = on ? [...others, mine] : others
    if (next.length) hooks[event] = next
    else delete hooks[event]
  }
  const out = { ...settings, hooks }
  if (!Object.keys(hooks).length) delete out.hooks
  return out
}

export function install(server, token, home = homedir(), from = fileURLToPath(import.meta.url)) {
  if (!/^ntf_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('That is not a notification token. Copy it from My account.')
  const at = places(home)
  // Read first, so a settings file that cannot be understood stops this before anything is written.
  const settings = existsSync(at.settings) ? JSON.parse(readFileSync(at.settings, 'utf8')) : {}
  mkdirSync(at.dir, { recursive: true, mode: 0o700 })
  if (from !== at.script) copyFileSync(from, at.script)
  writeFileSync(at.config, JSON.stringify({ server: address(server), token }), { mode: 0o600 })
  chmodSync(at.config, 0o600)
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(at.settings, `${JSON.stringify(hooked(settings, at.script, true), null, 2)}\n`)
}

export function uninstall(home = homedir()) {
  const at = places(home)
  if (existsSync(at.settings)) writeFileSync(at.settings, `${JSON.stringify(hooked(JSON.parse(readFileSync(at.settings, 'utf8')), at.script, false), null, 2)}\n`)
  rmSync(at.dir, { recursive: true, force: true })
}

async function wait() {
  const at = places()
  if (!existsSync(at.config)) return
  const config = JSON.parse(readFileSync(at.config, 'utf8'))
  let input = ''
  if (!process.stdin.isTTY) for await (const chunk of process.stdin) input += chunk
  const session = (() => {
    try {
      return JSON.parse(input).session_id
    } catch {
      return 'unknown'
    }
  })()
  if (!only(at.dir, session)) return
  for (const start = Date.now(); Date.now() - start < LONGEST; await new Promise((r) => setTimeout(r, EVERY))) {
    // The session is gone.
    if (process.ppid === 1) return
    try {
      const fresh = await news(config, at.dir)
      if (fresh.length) {
        process.stderr.write(fresh.join('\n'))
        process.exitCode = 2
        return
      }
    } catch (e) {
      if (e.over) return
    }
  }
}

async function main([what, server]) {
  if (what === 'wait') return wait()
  if (what === 'uninstall') return uninstall()
  if (what !== 'install' || !server) return console.log('Use: node notify.mjs install https://your-server   (or: uninstall)')
  const ask = createInterface({ input: process.stdin, output: process.stdout })
  const token = (await ask.question('Paste the notification token from My account: ')).trim()
  ask.close()
  install(server, token)
  console.log('Done. New Claude Code sessions will be told when a teammate needs you.')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv.slice(2))
