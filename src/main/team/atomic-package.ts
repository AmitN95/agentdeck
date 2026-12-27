import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Runner } from './hooks'

/**
 * Agent chats inside the Atomic Chat app are not sessions of ours: Atomic starts its bundled agent (Pi) itself and loads
 * only the packages the user added there. This is AgentDeck's package: a folder imported once (Agent packages → Add
 * package). Atomic copies it, so all it holds is where to look: the runner file, there only while the "Lessons in agents
 * started outside AgentDeck" switch is on. The rules themselves stay in the hook script, which updates with the app.
 * Atomic does not load package extensions in Plan Mode or secure projects.
 */

const NAME = 'agentdeck-lessons'
// Bump when EXTENSION changes: an imported copy is only replaced by importing again.
const VERSION = '1.0.0'

const runnerFile = (home: string) => join(home, 'atomic-runner.json')

/** Turns the imported package on (a runner) or leaves it installed and silent (null). */
export function setAtomicRunner(home: string, runner: Runner | null): void {
  if (!runner) return rmSync(runnerFile(home), { force: true })
  mkdirSync(home, { recursive: true })
  writeFileSync(runnerFile(home), JSON.stringify(runner))
}

/** Writes the folder to import and returns its path. */
export function writeAtomicPackage(home: string): string {
  const dir = join(home, 'atomic-package', NAME)
  mkdirSync(dir, { recursive: true })
  const manifest = { name: NAME, version: VERSION, description: "AgentDeck: the project's lessons at the start of an agent task, and a lesson asked for after it changes a repository.", keywords: ['pi-package'], type: 'module', pi: { extensions: ['index.js'] } }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2))
  writeFileSync(join(dir, 'index.js'), EXTENSION.replace('__RUNNER_FILE__', () => JSON.stringify(runnerFile(home))))
  return dir
}

export const EXTENSION = `import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const RUNNER_FILE = __RUNNER_FILE__

export default function (pi) {
  let runner
  try {
    runner = JSON.parse(readFileSync(RUNNER_FILE, 'utf8'))
  } catch {
    return
  }
  const { node, script, home } = runner
  const call = (args, cwd, input = '') => execFileSync(node, [script, ...args], { cwd, input, encoding: 'utf8', timeout: 30000, stdio: 'pipe' })
  const hook = (event, ctx, input) => {
    try {
      const out = call(['atomic', event, '--home', home, '--tools'], ctx.cwd, JSON.stringify({ cwd: ctx.cwd, session_id: ctx.sessionManager.getSessionId(), ...input }))
      return out ? JSON.parse(out) : null
    } catch {
      return null
    }
  }

  // Atomic starts its agent with no MCP servers, so the two answers are tools of this package.
  const tool = (name, command, field, description) =>
    pi.registerTool({
      name,
      label: name,
      description,
      exposure: 'direct',
      parameters: { type: 'object', properties: { [field]: { type: 'string', description } }, required: [field] },
      async execute(_id, params, _signal, _update, ctx) {
        const key = 'atomic-' + ctx.sessionManager.getSessionId()
        const text = call([command, '--home', home, '--key', key, String(params[field])], ctx.cwd)
        return { content: [{ type: 'text', text }], details: {} }
      }
    })
  tool('save_lesson', 'save', 'text', 'Save one short, durable lesson about this repository (a trap, a command that works, a decision; not task status). A person reviews it first.')
  tool('no_lesson', 'none', 'reason', 'Say why this task taught nothing new about the repository.')

  let lessons = ''
  let asked = false
  pi.on('session_start', (event, ctx) => {
    lessons = hook('start', ctx, { source: event.reason === 'reload' ? 'compact' : event.reason })?.hookSpecificOutput?.additionalContext ?? ''
  })
  pi.on('before_agent_start', (event) => {
    if (event.messageType === 'user') asked = false
    if (lessons) return { systemPrompt: event.systemPrompt + '\\n\\n' + lessons }
  })
  pi.on('agent_before_settle', (event, ctx) => {
    const out = hook('stop', ctx, { stop_hook_active: asked })
    if (out?.decision !== 'block') return
    asked = true
    return { entries: [...event.entries, { type: 'custom_message', customType: 'agentdeck-lessons', content: out.reason, display: true }], continue: true }
  })
}
`
