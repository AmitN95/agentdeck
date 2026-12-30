import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AgentId } from '../../shared/types'
import { isWindows, quoteArg } from '../platform'

/**
 * How each agent is held to the lesson rule (gate.ts): through the tool's own hooks, so it does not depend on a model
 * choosing to. A new agent does not compile until it says here which it is.
 *
 *  hooks: it is given the lessons at the start and sent back once when it ends a turn without answering.
 *  none:  nothing to hook (a plain shell). Agents run inside it are covered by the hooks installed for every agent.
 */
export const ENFORCEMENT: Record<AgentId, 'hooks' | 'none'> = {
  claude: 'hooks',
  ollama: 'hooks',
  codex: 'hooks', // Codex runs a new hook only after you trust it once (/hooks).
  gemini: 'hooks',
  atomic: 'hooks', // Pi takes an extension instead of hooks (PI_EXTENSION).
  shell: 'none'
}

export interface Runner {
  node: string
  /** lessons-hook.js, in a folder node can read. */
  script: string
  /** AgentDeck's folder. */
  home: string
}

const quoted = (s: string) => (isWindows ? `"${s}"` : `"${s.replace(/(["\\$`])/g, '\\$1')}"`)

/** The command a hook runs. The same for every session (which one it is comes from the environment), so it is trusted once. */
export const hookCommand = (r: Runner, tool: string, event: 'start' | 'stop', global = false): string =>
  `${quoted(r.node)} ${quoted(r.script)} ${tool} ${event} --home ${quoted(r.home)}${global ? ' --global' : ''}`

type Groups = Record<string, unknown[]>

export function claudeHooks(r: Runner, global = false): Groups {
  const group = (event: 'start' | 'stop') => [{ hooks: [{ type: 'command', command: hookCommand(r, 'claude', event, global), timeout: 30 }] }]
  return { SessionStart: group('start'), Stop: group('stop') }
}

export function codexHooks(r: Runner, global = false): Groups {
  const group = (event: 'start' | 'stop') => [{ hooks: [{ type: 'command', command: hookCommand(r, 'codex', event, global) }] }]
  return { SessionStart: group('start'), Stop: group('stop') }
}

/** Gemini CLI counts timeouts in milliseconds, and its "stop" is AfterAgent. */
export function geminiHooks(r: Runner, global = false): Groups {
  const group = (event: 'start' | 'stop') => [{ hooks: [{ type: 'command', name: `agentdeck-lessons-${event}`, command: hookCommand(r, 'gemini', event, global), timeout: 30_000 }] }]
  return { SessionStart: group('start'), AfterAgent: group('stop') }
}

/** Claude Code takes them as a plugin, which adds to your own hooks and to a profile's --settings instead of replacing them. */
export function claudePlugin(dir: string, hooks: Groups): string {
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true })
  mkdirSync(join(dir, 'hooks'), { recursive: true })
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'agentdeck-lessons', version: '1.0.0', description: 'AgentDeck lessons for every session' }, null, 2))
  // It may hold a session's token.
  writeFileSync(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ hooks }, null, 2), { mode: 0o600 })
  return `--plugin-dir ${quoteArg(dir)}`
}

/** Codex takes hooks as one-launch config, added to the ones in your files. */
export function codexFlags(r: Runner): string {
  return (['SessionStart', 'Stop'] as const)
    .map((event) => `-c ${quoteArg(`hooks.${event}=[{hooks=[{type="command",command=${JSON.stringify(hookCommand(r, 'codex', event === 'Stop' ? 'stop' : 'start'))}}]}]`)}`)
    .join(' ')
}

const MINE = 'lessons-hook.js'

/** A settings file's hooks with AgentDeck's replaced by `add` (nothing: removed), and everything else as it was. */
export function mergeHooks(current: unknown, add?: Groups): Groups {
  const hooks = (current && typeof current === 'object' && !Array.isArray(current) ? current : {}) as Groups
  const out: Groups = {}
  for (const [event, groups] of Object.entries(hooks)) {
    const kept = Array.isArray(groups) ? groups.filter((g) => !JSON.stringify(g).includes(MINE)) : groups
    if (!Array.isArray(kept) || kept.length) out[event] = kept
  }
  for (const [event, groups] of Object.entries(add ?? {})) out[event] = [...(out[event] ?? []), ...groups]
  return out
}

/** Writes the merged hooks into one settings file. A file that is there and not plain JSON is left alone. */
export function editHooks(file: string, add?: Groups): boolean {
  let cfg: Record<string, unknown> = {}
  const had = existsSync(file)
  if (had) {
    try {
      cfg = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false
    } catch {
      return false
    }
  } else if (!add) return true
  const before = JSON.stringify(cfg)
  const hooks = mergeHooks(cfg.hooks, add)
  if (Object.keys(hooks).length) cfg.hooks = hooks
  else delete cfg.hooks
  if (JSON.stringify(cfg) === before) return true
  mkdirSync(dirname(file), { recursive: true })
  // Your file, not ours: a link (dotfiles) is written through, and who may read it stays as it was. It can hold keys.
  const target = had ? realpathSync(file) : file
  const mode = had ? statSync(target).mode & 0o777 : undefined
  // Not writeWhole: its copy is `<file>.bak`, which here may be one you made.
  const tmp = `${target}.agentdeck.tmp`
  writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, mode === undefined ? {} : { mode })
  renameSync(tmp, target)
  if (mode !== undefined) chmodSync(target, mode)
  return true
}

export interface Everywhere {
  tool: 'Claude Code' | 'Codex' | 'Gemini CLI'
  file: string
  ok: boolean
}

/**
 * The same hooks in each agent's own settings, so sessions you start outside AgentDeck follow the rule too. Only tools
 * that are set up on this computer. `runner` null removes them.
 */
export function setEverywhere(runner: Runner | null, env: NodeJS.ProcessEnv = process.env, home = homedir()): Everywhere[] {
  const tools = [
    { tool: 'Claude Code', dir: env.CLAUDE_CONFIG_DIR || join(home, '.claude'), name: 'settings.json', hooks: claudeHooks },
    { tool: 'Codex', dir: env.CODEX_HOME || join(home, '.codex'), name: 'hooks.json', hooks: codexHooks },
    { tool: 'Gemini CLI', dir: join(home, '.gemini'), name: 'settings.json', hooks: geminiHooks }
  ] as const
  return tools
    .filter((t) => existsSync(t.dir))
    .map((t) => {
      const file = join(t.dir, t.name)
      let ok = false
      try {
        ok = editHooks(file, runner ? t.hooks(runner, true) : undefined)
      } catch {
        /* a read-only settings file: reported as not done */
      }
      return { tool: t.tool, file, ok }
    })
}

/**
 * The same rule for Pi (Atomic Chat's agent), as an extension it loads with `-e <file>`, with AGENTDECK_HOOK_RUNNER and
 * AGENTDECK_LESSONS in its environment.
 */
export const PI_EXTENSION = `import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export default function (pi) {
  const given = process.env.AGENTDECK_HOOK_RUNNER
  // With no node on this computer there is no hook script: the lessons are the worktree's file, and the app answers.
  const app = process.env.AGENTDECK_STOP
  if (!given && !app) return
  const { node, script, home } = given ? JSON.parse(given) : {}
  const run = (event, input) => {
    try {
      const out = execFileSync(node, [script, 'pi', event, '--home', home], { input: JSON.stringify(input), encoding: 'utf8', timeout: 30000 })
      return out ? JSON.parse(out) : null
    } catch {
      return null
    }
  }
  const start = (event, ctx) => {
    if (given) return run('start', { cwd: ctx.cwd, source: event.reason === 'reload' ? 'compact' : event.reason })?.hookSpecificOutput?.additionalContext ?? ''
    try {
      return readFileSync(join(process.env.AGENTDECK_CONTEXT, 'LEARNINGS.md'), 'utf8').slice(0, 8000)
    } catch {
      return ''
    }
  }
  const stop = async (input) => {
    if (given) return run('stop', input)
    try {
      const { url, headers } = JSON.parse(app)
      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(input), signal: AbortSignal.timeout(30000) })
      return await res.json()
    } catch {
      return null
    }
  }
  let lessons = ''
  let asked = false
  pi.on('session_start', (event, ctx) => {
    lessons = start(event, ctx)
  })
  pi.on('before_agent_start', (event) => {
    if (event.messageType === 'user') asked = false
    if (lessons) return { systemPrompt: event.systemPrompt + '\\n\\n' + lessons }
  })
  pi.on('agent_before_settle', async (event, ctx) => {
    const out = await stop({ cwd: ctx.cwd, stop_hook_active: asked })
    if (out?.decision !== 'block') return
    asked = true
    return { entries: [...event.entries, { type: 'custom_message', customType: 'agentdeck-lessons', content: out.reason, display: true }], continue: true }
  })
}
`
