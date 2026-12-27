// What an agent's hooks run (lessons-hook.js <claude|codex|gemini|pi> <start|stop> --home <dir> [--global]) and what an
// agent without the MCP tools runs (lessons-hook.js <save|none> --home <dir> --key <key> "text"). hook-main.ts runs it.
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

/** What one run of the script was given. */
export interface Run {
  argv: string[]
  env: NodeJS.ProcessEnv
  /** This script, for the command an agent without the MCP tools is told to run. */
  self: string
  cwd: string
  input: () => Promise<string>
}

const flag = (run: Run, name: string) => {
  const i = run.argv.indexOf(`--${name}`)
  return i < 0 ? '' : (run.argv[i + 1] ?? '')
}

/** AgentDeck's own sessions say where they belong; any other is found from its folder, as AgentDeck would. */
async function where(run: Run, cwd: string): Promise<Where | null> {
  const home = flag(run, 'home')
  const given = run.env.AGENTDECK_LESSONS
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

const quoted = (s: string) => `"${s.replace(/(["\\$`])/g, '\\$1')}"`

/** How to answer: the MCP tools in a session AgentDeck wired, a command anywhere else. */
function rule(run: Run, key: string): string {
  const command = `${quoted(process.execPath)} ${quoted(run.self)}`
  const tail = `--home ${quoted(flag(run, 'home'))} --key ${quoted(key)}`
  const how = run.env.AGENTDECK_LESSONS || run.argv.includes('--tools')
    ? 'call save_lesson (one or two sentences: a trap, a command that works, a decision; not task status), or no_lesson with why there is nothing new (both are AgentDeck tools)'
    : `run  ${command} save ${tail} "ONE SENTENCE"  (a trap, a command that works, a decision; not task status), or  ${command} none ${tail} "why there is nothing new"`
  return `AgentDeck rule: after you change this repository, and before you end your turn, ${how}.`
}

async function hook(run: Run, tool: string, event: string): Promise<string> {
  // The hooks installed for every agent stand aside in a session AgentDeck wired itself.
  if (run.argv.includes('--global') && run.env.AGENTDECK_LESSONS) return ''
  const input = JSON.parse((await run.input()) || '{}') as { session_id?: string; cwd?: string; source?: string; stop_hook_active?: boolean }
  const cwd = input.cwd || run.cwd
  const w = await where(run, cwd)
  if (!w) return ''
  const key = run.env.AGENTDECK_SESSION || `${tool}-${input.session_id ?? 'unknown'}`
  if (event === 'start') {
    startGate(w.team.dir, key, cwd, input.source)
    const context = `${lessonsBlock(w.repo, await w.team.learnings(w.repo))}\n${rule(run, key)}`
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } })
  }
  if (event !== 'stop' || !stopGate(w.team.dir, key, cwd, !!input.stop_hook_active)) return ''
  // Gemini CLI calls it "deny"; Claude Code and Codex, "block".
  const reason = `This session changed the repository but has not answered for its lesson. ${rule(run, key)} Then finish as you were going to.`
  return JSON.stringify({ decision: tool === 'gemini' ? 'deny' : 'block', reason })
}

async function answer(run: Run, command: 'save' | 'none'): Promise<string> {
  const text = (run.argv.at(-1) ?? '').trim()
  const key = flag(run, 'key')
  if (!key || !text || text === key) throw new Error('usage: lessons-hook <save|none> --home <dir> --key <key> "text"')
  const w = await where(run, run.cwd)
  if (!w) throw new Error('Run this inside the git repository you worked on.')
  let said = 'Noted.\n'
  if (command === 'save') {
    const tool = key.split('-')[0]
    const agent = (tool in AGENTS ? tool : 'shell') as AgentId
    const r = await w.team.suggestLesson({ repo: w.repo, text: text.slice(0, 4000), agent, session: key })
    said = 'skipped' in r ? 'Not saved: it is already known.\n' : 'Saved as a suggestion: a person reviews it in AgentDeck.\n'
  }
  answerGate(w.team.dir, key)
  return said
}

/** What the script prints for one run. */
export async function runHook(run: Run): Promise<string> {
  const [first, second] = run.argv
  if (!flag(run, 'home')) throw new Error('--home is required')
  return first === 'save' || first === 'none' ? answer(run, first) : hook(run, first, second)
}
