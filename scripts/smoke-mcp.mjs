// Runs after the build: copies each built MCP server out as the app does, and starts it with plain node.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'agentdeck-smoke-'))
const servers = { 'lessons-mcp.js': ['--home', dir, '--team-dir', dir, '--repo', 'smoke'], 'knowledge-mcp.js': ['--vault', dir, '--project', 'smoke'] }
try {
  if (existsSync('out/main/chunks')) cpSync('out/main/chunks', join(dir, 'chunks'), { recursive: true })
  for (const [name, args] of Object.entries(servers)) {
    cpSync(join('out/main', name), join(dir, name))
    const input = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`
    const out = execFileSync(process.execPath, [join(dir, name), ...args], { input, encoding: 'utf8', timeout: 20_000 })
    if (!out.includes('"serverInfo"')) throw new Error(`${name} did not answer: ${out}`)
    console.log(`smoke: ${name} starts`)
  }
  // The hook every agent runs: in a repository it answers with the lessons and the rule. A repository of its own, so
  // the build also works from GitHub's "Source code" zip, which is not one.
  const repo = join(dir, 'repo')
  execFileSync('git', ['init', '--quiet', repo])
  cpSync('out/main/lessons-hook.js', join(dir, 'lessons-hook.js'))
  const started = execFileSync(process.execPath, [join(dir, 'lessons-hook.js'), 'claude', 'start', '--home', join(dir, 'home')], {
    input: JSON.stringify({ session_id: 'smoke', cwd: repo }),
    cwd: repo,
    env: { ...process.env, AGENTDECK_LESSONS: '', AGENTDECK_SESSION: '' },
    encoding: 'utf8',
    timeout: 20_000
  })
  if (!started.includes('additionalContext') || !started.includes('AgentDeck rule')) throw new Error(`lessons-hook.js did not answer: ${started}`)
  console.log('smoke: lessons-hook.js answers')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
