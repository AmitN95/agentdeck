// What an agent's hooks run: node lessons-hook.js <claude|codex|gemini|pi> <start|stop> --home <dir> [--global]
// and what an agent without the MCP tools runs: node lessons-hook.js <save|none> --home <dir> --key <key> "text"
import { execFileSync } from 'node:child_process'
import { AGENTS, type AgentId } from '../../shared/types'
import { repoKey } from '../git'
import { answerGate, lessonsBlock, startGate, stopGate } from './gate'
import { Team } from './index'
import { Teams } from './registry'

interface Where {
  team: Team
  repo: string
}

const argv = process.argv.slice(2)
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`)
  return i < 0 ? '' : (argv[i + 1] ?? '')
}
const home = flag('home')

/** AgentDeck's own sessions say where they belong; any other is found from its folder, as AgentDeck would. */
async function where(cwd: string): Promise<Where | null> {
  const given = process.env.AGENTDECK_LESSONS
  if (given) {
    const g = JSON.parse(given) as { repo: string; teamDir: string; teamId: string }
    return { team: new Team(home, g.teamDir, g.teamId), repo: g.repo }
  }
  try {
    execFileSync('git', ['-C', cwd, 'rev-parse', '--git-dir'], { stdio: 'ignore', timeout: 5000 })
  } catch {
    return null
  }
  const repo = await repoKey(cwd)
  const teams = new Teams(home)
  return { team: teams.get(teams.teamFor(repo)), repo }
}

const sessionKey = (tool: string, id: unknown) => process.env.AGENTDECK_SESSION || `${tool}-${String(id ?? 'unknown')}`
const quoted = (s: string) => `"${s.replace(/(["\\$`])/g, '\\$1')}"`

/** How to answer: the MCP tools in a session AgentDeck wired, a command anywhere else. */
function rule(key: string): string {
  const command = `${quoted(process.execPath)} ${quoted(process.argv[1])}`
  const tail = `--home ${quoted(home)} --key ${quoted(key)}`
  const how = process.env.AGENTDECK_LESSONS
    ? 'call save_lesson (one or two sentences: a trap, a command that works, a decision; not task status), or no_lesson with why there is nothing new (both are AgentDeck MCP tools)'
    : `run  ${command} save ${tail} "ONE SENTENCE"  (a trap, a command that works, a decision; not task status), or  ${command} none ${tail} "why there is nothing new"`
  return `AgentDeck rule: after you change this repository, and before you end your turn, ${how}.`
}

async function hook(tool: string, event: string): Promise<void> {
  // The hooks installed for every agent stand aside in a session AgentDeck wired itself.
  if (argv.includes('--global') && process.env.AGENTDECK_LESSONS) return
  let raw = ''
  for await (const chunk of process.stdin) raw += chunk
  const input = JSON.parse(raw || '{}') as { session_id?: string; cwd?: string; source?: string; stop_hook_active?: boolean }
  const cwd = input.cwd || process.cwd()
  const w = await where(cwd)
  if (!w) return
  const key = sessionKey(tool, input.session_id)
  if (event === 'start') {
    startGate(w.team.dir, key, cwd, input.source)
    const context = `${lessonsBlock(w.repo, await w.team.learnings(w.repo))}\n${rule(key)}`
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }))
  } else if (event === 'stop' && stopGate(w.team.dir, key, cwd, !!input.stop_hook_active)) {
    // Gemini CLI calls it "deny"; Claude Code and Codex, "block".
    const reason = `This session changed the repository but has not answered for its lesson. ${rule(key)} Then finish as you were going to.`
    process.stdout.write(JSON.stringify({ decision: tool === 'gemini' ? 'deny' : 'block', reason }))
  }
}

async function answer(command: 'save' | 'none'): Promise<void> {
  const text = (argv.at(-1) ?? '').trim()
  const key = flag('key')
  if (!key || !text || text === key) throw new Error('usage: lessons-hook <save|none> --home <dir> --key <key> "text"')
  const w = await where(process.cwd())
  if (!w) throw new Error('Run this inside the git repository you worked on.')
  if (command === 'save') {
    const tool = key.split('-')[0]
    const agent = (tool in AGENTS ? tool : 'shell') as AgentId
    const r = await w.team.suggestLesson({ repo: w.repo, text: text.slice(0, 4000), agent, session: key })
    process.stdout.write('skipped' in r ? 'Not saved: it is already known.\n' : 'Saved as a suggestion: a person reviews it in AgentDeck.\n')
  } else process.stdout.write('Noted.\n')
  answerGate(w.team.dir, key)
}

async function main(): Promise<void> {
  const [first, second] = argv
  if (!home) throw new Error('--home is required')
  if (first === 'save' || first === 'none') return answer(first)
  await hook(first, second)
}

// A team reached over SSH keeps a tunnel open: an agent waits for its hook, so leave as soon as the work is done.
main().then(
  () => process.stdout.write('', () => process.exit(0)),
  (e: Error) => {
    // Never exit 2: that would block the agent because of our own failure.
    process.stderr.write(`AgentDeck lessons: ${e.message}\n`, () => process.exit(1))
  }
)
