import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { MODEL_NAME, type AtomicChat, type Presence, type Project, type SessionStatus } from '../shared/types'
import { findSecret, oneLine } from './knowledge/note'
import { readSaved, writeWhole } from './safe-write'

/**
 * Atomic Chat keeps each conversation on this computer as threads/<id>/thread.json and messages.jsonl. AgentDeck only
 * reads them. A conversation belongs to a project because Atomic ran it in a folder of that project, or because you
 * chose one.
 */

/** Atomic Chat's Local API Server, as its own state file describes it. The key is in the app only, so it comes from you. */
export function atomicServer(env: NodeJS.ProcessEnv = process.env): { url: string; prefix: string; key: string; needsKey: boolean } {
  const c = json(read(join(atomicDataDir(env), 'local-api-server.json'))) ?? {}
  const host = typeof c.host === 'string' && /^[\w.-]+$/.test(c.host) && c.host !== '0.0.0.0' ? c.host : '127.0.0.1'
  const port = Number.isInteger(c.port) && c.port > 0 && c.port < 65536 ? c.port : 1337
  const prefix = typeof c.prefix === 'string' && /^(\/[\w-]+)*$/.test(c.prefix) ? c.prefix : '/v1'
  return { url: `http://${host}:${port}`, prefix, key: env.ATOMIC_CHAT_API_KEY?.trim() || '', needsKey: c.requires_api_key === true }
}

/** The models the server offers, with each one's window where it says; null when it does not answer. */
async function listing(fetchFn: typeof fetch, env: NodeJS.ProcessEnv): Promise<{ id: string; window?: number }[] | null> {
  const s = atomicServer(env)
  try {
    const r = await fetchFn(`${s.url}${s.prefix}/models`, { signal: AbortSignal.timeout(3000), ...(s.key && { headers: { Authorization: `Bearer ${s.key}` } }) })
    if (!r.ok) return null
    const body = (await r.json()) as { data?: { id?: unknown; owned_by?: unknown; context_length?: unknown }[] }
    return (body.data ?? [])
      .filter((m) => typeof m.id === 'string' && MODEL_NAME.test(m.id) && !/embed/i.test(`${m.id} ${m.owned_by}`))
      .map((m) => ({ id: m.id as string, ...(Number.isInteger(m.context_length) && (m.context_length as number) > 0 && { window: m.context_length as number }) }))
  } catch {
    return null
  }
}

/** The models of a running Local API Server; empty when it is off. */
export async function atomicModels(fetchFn: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  return ((await listing(fetchFn, env)) ?? []).map((m) => m.id)
}

/** Why no model came back, for someone who has to fix it. */
export function atomicDown(env: NodeJS.ProcessEnv = process.env): string {
  const s = atomicServer(env)
  return s.needsKey && !s.key
    ? 'Atomic Chat asks for an API key. Turn the key off in its Local API Server settings, or start AgentDeck with ATOMIC_CHAT_API_KEY set.'
    : `Atomic Chat's server is not answering at ${s.url}. In Atomic Chat, turn on the Local API Server and download a model.`
}

/**
 * Environment that points Claude Code at Atomic Chat, the way Atomic's own "connect Claude Code" does, but for one
 * session only: your ~/.claude/settings.json is not touched. Every Claude tier is the chosen model, so background calls
 * stay local too, and the window tells Claude Code when to compact.
 */
export async function atomicEnv(model: string | undefined, fetchFn: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<Record<string, string>> {
  const s = atomicServer(env)
  const window = (await listing(fetchFn, env))?.find((m) => m.id === model)?.window
  return {
    ANTHROPIC_BASE_URL: s.url,
    ANTHROPIC_AUTH_TOKEN: s.key || 'atomic',
    ANTHROPIC_API_KEY: '',
    CLAUDE_CODE_USE_BEDROCK: '',
    CLAUDE_CODE_USE_VERTEX: '',
    CLAUDE_CODE_USE_FOUNDRY: '',
    ...(model && { ANTHROPIC_MODEL: model, ANTHROPIC_DEFAULT_OPUS_MODEL: model, ANTHROPIC_DEFAULT_SONNET_MODEL: model, ANTHROPIC_DEFAULT_HAIKU_MODEL: model }),
    ...(window && { CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(window), CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(Math.min(Math.floor(window / 4), 8192)) })
  }
}

/** A conversation is live while something was said this recently. */
export const LIVE_MS = 30 * 60_000
/** Older conversations are not listed (Build from past work still reads them). */
export const LISTED_MS = 7 * 24 * 60 * 60_000

const read = (file: string): string => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}
const json = (text: string): Record<string, any> | null => {
  try {
    const v = JSON.parse(text) as unknown
    return v && typeof v === 'object' ? (v as Record<string, any>) : null
  } catch {
    return null
  }
}

/** Where Atomic Chat keeps its data: the folder chosen in its own settings, else its default. */
export function atomicDataDir(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string {
  if (env.AGENTDECK_ATOMIC_DIR) return env.AGENTDECK_ATOMIC_DIR
  const roaming = env.APPDATA || join(home, 'AppData', 'Roaming')
  const mac = join(home, 'Library', 'Application Support')
  const config = platform === 'darwin' ? mac : platform === 'win32' ? roaming : env.XDG_CONFIG_HOME || join(home, '.config')
  const data = platform === 'darwin' ? mac : platform === 'win32' ? roaming : env.XDG_DATA_HOME || join(home, '.local', 'share')
  for (const app of ['Atomic-Chat', 'chat.atomic.app', 'Atomic Chat']) {
    const chosen = json(read(join(config, app, 'settings.json')))?.data_folder
    if (typeof chosen === 'string' && existsSync(chosen)) return chosen
  }
  return join(data, 'Atomic Chat', 'data')
}

export interface Thread {
  id: string
  title: string
  model: string
  provider: string
  replies: number
  written: number
  speed: number
  /** The folder an agent conversation worked in; empty for a plain chat. */
  cwd: string
  /** Its messages, which Build from past work reads. */
  file: string
  at: number
  size: number
  /** The last message is yours and no reply is saved yet. */
  asking: boolean
}

export class AtomicThreads {
  /** Parsed once per change: conversations grow to megabytes and are polled. */
  private cache = new Map<string, { stamp: string; thread: Thread }>()

  constructor(private readonly dir: () => string = atomicDataDir) {}

  list(): Thread[] {
    const root = join(this.dir(), 'threads')
    let ids: string[]
    try {
      ids = readdirSync(root)
    } catch {
      return []
    }
    return ids.flatMap((id) => this.thread(root, id) ?? []).sort((a, b) => b.at - a.at)
  }

  private thread(root: string, id: string): Thread | null {
    const file = join(root, id, 'messages.jsonl')
    const meta = join(root, id, 'thread.json')
    let stamp: string
    let at: number
    let size: number
    try {
      const m = statSync(file)
      stamp = `${m.mtimeMs}:${m.size}:${statSync(meta).mtimeMs}`
      at = m.mtimeMs
      size = m.size
    } catch {
      return null // nothing said yet, or deleted
    }
    const known = this.cache.get(id)
    if (known?.stamp === stamp) return known.thread
    const t = json(read(meta))
    if (!t) return null
    const lines = read(file).trimEnd().split('\n')
    const thread: Thread = {
      id,
      title: oneLine(t.title).slice(0, 120) || 'Untitled chat',
      ...usage(lines, t.model),
      cwd: typeof t.metadata?.agent?.cwd === 'string' ? t.metadata.agent.cwd : '',
      file,
      at,
      size,
      asking: json(lines[lines.length - 1])?.role === 'user'
    }
    this.cache.set(id, { stamp, thread })
    return thread
  }
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/** Which model answered and how much, from what Atomic records on each reply. */
function usage(lines: string[], set: Record<string, any> | undefined): Pick<Thread, 'model' | 'provider' | 'replies' | 'written' | 'speed'> {
  let model = ''
  let provider = ''
  let replies = 0
  let written = 0
  let speed = 0
  for (const line of lines) {
    const m = json(line)
    if (m?.role !== 'assistant') continue
    replies++
    const meta = m.metadata
    // A conversation can switch models half way: the last one that replied is the one to show.
    if (typeof meta?.modelId === 'string') [model, provider] = [meta.modelId, String(meta.providerId ?? '')]
    written += count(meta?.usage?.outputTokens)
    speed = count(meta?.tokenSpeed?.tokenSpeed) || speed
  }
  return {
    model: oneLine(model || set?.id).slice(0, 120),
    provider: oneLine(provider || set?.provider).replace(/-upstream$/, '').slice(0, 40),
    replies,
    written,
    speed: Math.round(speed)
  }
}

export function atomicStatus(t: Thread, now = Date.now()): SessionStatus {
  if (now - t.at > LIVE_MS) return 'exited'
  return t.asking ? 'running' : 'waiting'
}

/** What was said, for Build from past work: your requests and substantial answers. No tool traffic, no secrets. */
export function atomicConversation(content: string): string {
  const out: string[] = []
  for (const line of content.split('\n')) {
    const m = json(line)
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || !Array.isArray(m.content)) continue
    const said = (m.content as any[]).flatMap((c) => (c?.type === 'text' && typeof c.text?.value === 'string' ? [c.text.value.trim() as string] : []))
    // An agent turn narrates between tool calls; what it concluded is the last thing it said.
    const text = m.role === 'user' ? said.join('\n') : (said[said.length - 1] ?? '')
    if (text.length < (m.role === 'user' ? 1 : 200) || findSecret(text)) continue
    out.push(`${m.role === 'user' ? 'You' : 'Agent'}: ${text.length > 2500 ? `${text.slice(0, 2500)}…` : text}`)
  }
  return out.join('\n\n')
}

/** Your choice per conversation: a project folder, or '' for "not a project". */
export class AtomicChoices {
  constructor(private readonly file: string) {}

  all(): Record<string, string> {
    const saved = readSaved<unknown>(this.file, null)
    if (!saved || typeof saved !== 'object') return {}
    return Object.fromEntries(Object.entries(saved).filter(([, v]) => typeof v === 'string')) as Record<string, string>
  }

  /** null forgets the choice, so the folder decides again. */
  set(id: string, path: string | null): void {
    const next = this.all()
    if (path === null) delete next[id]
    else next[id] = path
    writeWhole(this.file, JSON.stringify(next))
  }
}

const inside = (dir: string, root: string) => dir === root || dir.startsWith(root + sep)

export interface AtomicProject extends Project {
  /** The folder its session worktrees are made in. */
  worktrees: string
}

/** The project a conversation belongs to, and whether its folder (not you) said so. */
export function atomicProject(t: Thread, projects: AtomicProject[], choices: Record<string, string>): { project?: AtomicProject; auto: boolean; ignored: boolean } {
  const chosen = choices[t.id]
  if (chosen !== undefined) return { project: projects.find((p) => p.path === chosen), auto: false, ignored: chosen === '' }
  if (!t.cwd) return { auto: false, ignored: false }
  const cwd = resolve(t.cwd)
  // The deepest match wins when one repository sits inside another.
  const found = projects.filter((p) => inside(cwd, resolve(p.path)) || inside(cwd, resolve(p.worktrees))).sort((a, b) => b.path.length - a.path.length)[0]
  return { project: found, auto: !!found, ignored: false }
}

export function atomicChats(threads: Thread[], projects: AtomicProject[], choices: Record<string, string>, now = Date.now()): AtomicChat[] {
  return threads
    .filter((t) => now - t.at <= LISTED_MS)
    .map((t) => {
      const { project, auto, ignored } = atomicProject(t, projects, choices)
      return {
        id: t.id,
        title: t.title,
        model: t.model,
        provider: t.provider,
        replies: t.replies,
        written: t.written,
        speed: t.speed,
        at: t.at,
        status: atomicStatus(t, now),
        auto,
        ignored,
        ...(project && { path: project.path, repoKey: project.key })
      }
    })
}

/**
 * What teammates see of your live conversations. Never the title: Atomic makes it from what you typed, and these are
 * chats you did not start in AgentDeck.
 */
export function atomicPresence(chats: AtomicChat[], who: { user: string; machine: string; cloud: boolean }, now = new Date()): Presence[] {
  return chats
    .filter((c) => c.status !== 'exited' && c.repoKey)
    .map((c) => ({
      id: `atomic-${c.id}`.slice(0, 64),
      repo: c.repoKey!,
      user: who.user,
      machine: who.machine,
      title: 'Atomic Chat',
      // A team server refuses an empty branch, and a chat has none.
      branch: 'chat',
      // Team servers list an outside agent as 'mcp'; the Supabase table has no such value.
      agent: (who.cloud ? 'shell' : 'mcp') as Presence['agent'],
      status: c.status,
      updatedAt: now.toISOString()
    }))
}
