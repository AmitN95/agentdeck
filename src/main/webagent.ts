// Claude Code on the web reads a project's own .claude/settings.json and .mcp.json, and nothing from this computer. This writes
// the files that make such a session show on the team and use its lessons. Nothing about the team is written into them: the
// server's address and the token are variables of the cloud environment, so the files are safe in a public repository.
import { writeOwnFile } from './safe-write'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import reporter from '../../server/reporter.mjs?raw'
import type { WebSetup } from '../shared/types'
import { git } from './git'

const SCRIPT = '.claude/agentdeck-reporter.mjs'
const SETTINGS = '.claude/settings.json'
const MCP = '.mcp.json'
/** Not "agentdeck": a session AgentDeck starts may already have a server of that name. */
const SERVER = 'agentdeck-team'

// Only in cloud sessions: on a teammate's own computer the hook does nothing. Node reaches the network through the
// environment's proxy only when told to.
const COMMAND = `if [ "$CLAUDE_CODE_REMOTE" = true ]; then NODE_USE_ENV_PROXY=1 node "$CLAUDE_PROJECT_DIR/${SCRIPT}"; fi`

/** The events the reporter reads (docs/events.md). The ones that are not waited for must not slow the agent down. */
const EVENTS: [event: string, matcher: string | undefined, wait: boolean][] = [
  ['SessionStart', undefined, true],
  ['UserPromptSubmit', undefined, true],
  ['PreToolUse', 'AskUserQuestion', false],
  ['PostToolUse', undefined, false],
  ['PermissionRequest', undefined, false],
  ['Elicitation', undefined, false],
  ['PostModelSwitch', undefined, false],
  ['Stop', undefined, false],
  ['StopFailure', undefined, false],
  ['SessionEnd', undefined, true]
]

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A project's own file as an object, {} when there is none. One that cannot be read as an object is never overwritten. */
function read(dir: string, file: string): Json {
  const path = join(dir, file)
  if (!existsSync(path)) return {}
  let value: unknown
  try {
    value = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new Error(`${file} is not valid JSON. Fix it, then try again.`)
  }
  if (!isObject(value)) throw new Error(`${file} is not a JSON object. Fix it, then try again.`)
  return value
}

const ours = (group: unknown): boolean =>
  isObject(group) && Array.isArray(group.hooks) && group.hooks.some((h) => isObject(h) && typeof h.command === 'string' && h.command.includes('agentdeck-reporter.mjs'))

/** The project's settings with our hooks: every other hook stays, and an earlier setup of ours is replaced. */
export function withHooks(settings: Json): Json {
  const hooks: Json = isObject(settings.hooks) ? { ...settings.hooks } : {}
  for (const [event, matcher, wait] of EVENTS) {
    const groups = hooks[event] ?? []
    if (!Array.isArray(groups)) throw new Error(`${SETTINGS} has a "${event}" hook that is not a list. Fix it, then try again.`)
    const command = { type: 'command', command: COMMAND, timeout: 10, ...(!wait && { async: true }) }
    hooks[event] = [...groups.filter((g) => !ours(g)), { ...(matcher && { matcher }), hooks: [command] }]
  }
  return { ...settings, hooks }
}

export function withServer(config: Json): Json {
  const servers = isObject(config.mcpServers) ? config.mcpServers : {}
  const server = { type: 'http', url: '${AGENTDECK_URL}/mcp', headers: { Authorization: 'Bearer ${AGENTDECK_TOKEN}' } }
  return { ...config, mcpServers: { ...servers, [SERVER]: server } }
}

/** A link in the project must not send a write somewhere else on this computer. */
function refuseLinks(dir: string): void {
  for (const path of ['.claude', SCRIPT, SETTINGS, MCP]) {
    if (lstatSync(join(dir, path), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${path} is a link. Replace it with a real file or folder first.`)
  }
}

export async function writeWebSetup(dir: string): Promise<WebSetup> {
  if (!existsSync(join(dir, '.git'))) throw new Error(`Choose the top folder of a git project: ${basename(dir)} has no .git.`)
  refuseLinks(dir)
  // Both files are worked out before anything is written, so a broken one leaves the project as it was.
  const settings = withHooks(read(dir, SETTINGS))
  const mcp = withServer(read(dir, MCP))
  mkdirSync(join(dir, '.claude'), { recursive: true })
  writeFileSync(join(dir, SCRIPT), reporter)
  writeFileSync(join(dir, SETTINGS), `${JSON.stringify(settings, null, 2)}\n`)
  writeOwnFile(join(dir, MCP), `${JSON.stringify(mcp, null, 2)}\n`)
  const files = [SCRIPT, SETTINGS, MCP]
  // A cloud session gets a clone, so a file git ignores never reaches it. check-ignore fails when nothing is ignored.
  const ignored = await git(dir, ['check-ignore', ...files]).then((out) => out.split('\n').filter(Boolean), () => [])
  return { folder: basename(dir), files, ignored }
}
