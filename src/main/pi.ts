import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { Endpoint } from './atomic-engine'
import { PI_APPROVAL } from './pi-approval'
import { invoke, isWindows, quoteArg, shellArgs, userShell } from './platform'
import { execFile } from 'node:child_process'

/**
 * Atomic Chat ships its own coding agent (Pi) inside the app, and that is what an Atomic Chat session runs. Each
 * worktree gets its own Pi folder under AgentDeck's, holding the provider, the session's notes servers and the
 * conversations, so your ~/.pi and Atomic Chat's own settings are never touched.
 */

/** Where Atomic Chat's bundled agent is on this computer. */
export function piBinaries(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string[] {
  if (env.AGENTDECK_PI) return [env.AGENTDECK_PI]
  if (platform === 'darwin') return ['/Applications', join(home, 'Applications')].map((d) => join(d, 'Atomic Chat.app/Contents/Resources/resources/pi/pi'))
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    return [join(local, 'Programs', 'Atomic Chat'), join(local, 'Atomic Chat')].map((d) => join(d, 'resources', 'pi', 'pi.exe'))
  }
  return ['/usr/lib/Atomic Chat/resources/pi/pi', '/opt/Atomic Chat/resources/pi/pi']
}

/** The Pi folder of one worktree. */
export function piDir(worktree: string): string {
  const home = process.env.AGENTDECK_HOME ?? join(homedir(), '.agentdeck')
  const name = `${basename(worktree)}-${[...worktree].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 0).toString(36)}`
  return join(home, 'atomic-agent', name.replace(/[^\w.-]/g, '-'))
}

/** The conversations Pi saved for a worktree. */
export function piFiles(worktree: string): string[] {
  const root = join(piDir(worktree), 'sessions')
  try {
    return readdirSync(root).flatMap((d) =>
      readdirSync(join(root, d))
        .filter((f) => f.endsWith('.jsonl'))
        .map((f) => join(root, d, f))
    )
  } catch {
    return []
  }
}

const saved = (file: string): Record<string, any> => {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {}
  } catch {
    return {}
  }
}
const write = (file: string, value: unknown) => {
  // The API key and a session's token may be in here: for this user only.
  writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 })
  chmodSync(file, 0o600)
}

/**
 * Writes what Pi reads before it starts: Atomic Chat's server as the provider, with every model it serves (so /model
 * switches between them), the window to compact by, and the session's notes servers. Returns the folder.
 */
export function preparePi(worktree: string, model: string, server: Endpoint, mcpServers: Record<string, unknown> = {}): string {
  const dir = piDir(worktree)
  mkdirSync(dir, { recursive: true })
  const models = server.models.some((m) => m.id === model) ? server.models : [{ id: model }, ...server.models]
  write(join(dir, 'models.json'), {
    providers: {
      atomic: {
        name: 'Atomic Chat',
        api: 'openai-completions',
        apiKey: server.key || 'atomic',
        baseUrl: `${server.url}${server.prefix}`,
        models: models.map((m) => ({ id: m.id, ...(m.window && { contextWindow: m.window, maxTokens: Math.min(Math.floor(m.window / 4), 8192) }) }))
      }
    }
  })
  // Compaction starts with a quarter of the window left: Pi's defaults are larger than many local windows.
  const modelOverrides = Object.fromEntries(
    models.flatMap((m) => (m.window ? [[`atomic/${m.id}`, { reserveTokens: Math.floor(m.window / 4), keepRecentTokens: Math.min(Math.floor(m.window / 4), 20_000) }]] : []))
  )
  write(join(dir, 'settings.json'), { ...saved(join(dir, 'settings.json')), defaultProvider: 'atomic', defaultModel: model, compaction: { modelOverrides } })
  // Pi asks nothing on its own: this makes it ask before a command or a change outside the worktree. It loads from the
  // session's own folder, so no command line can leave it out.
  mkdirSync(join(dir, 'extensions'), { recursive: true })
  writeFileSync(join(dir, 'extensions', 'agentdeck-approval.js'), PI_APPROVAL)
  // Declared to the model like built-in tools: a small local model will not go looking for them.
  write(join(dir, 'mcp.json'), { mcpServers: Object.fromEntries(Object.entries(mcpServers).map(([name, s]) => [name, { ...(s as object), exposure: 'direct' }])) })
  return dir
}

export const hasPiConversation = (worktree: string): boolean => existsSync(join(piDir(worktree), 'sessions')) && piFiles(worktree).length > 0

/** One question to Atomic Chat's agent with no tools and nothing saved (the supervisor). The prompt goes in on stdin. */
export async function askPi(pi: string, model: string, server: Endpoint, prompt: string): Promise<string> {
  const dir = preparePi(join(process.env.AGENTDECK_HOME ?? join(homedir(), '.agentdeck'), 'supervisor'), model, server)
  const flags = `-p --no-session --no-tools --no-extensions --no-mcp --no-skills --no-context-files --provider atomic --model ${quoteArg(model)}`
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PI_CODING_AGENT_DIR: dir, PI_OFFLINE: '1' }
    const child = execFile(userShell(), shellArgs(`${invoke(pi)} ${flags}`), { cwd: dir, env, timeout: isWindows ? 300_000 : 180_000, windowsHide: true, maxBuffer: 1 << 20 }, (e, out) => (e ? reject(e) : resolve(out)))
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(prompt)
  })
}

export interface PiEntry {
  type?: string
  timestamp?: string
  message?: {
    role?: string
    content?: unknown
    model?: string
    usage?: Record<string, unknown>
    toolCallId?: string
    isError?: boolean
    durationMs?: number
  }
}

/** The message entries of a Pi conversation, in order. */
export function piEntries(content: string): PiEntry[] {
  const out: PiEntry[] = []
  for (const line of content.split('\n')) {
    if (!line.includes('"message"')) continue
    try {
      const j = JSON.parse(line) as PiEntry
      if (j.type === 'message' && j.message) out.push(j)
    } catch {
      /* a line still being written */
    }
  }
  return out
}
