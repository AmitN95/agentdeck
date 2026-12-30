import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { staysInside } from '../safe-write'
import { dirname, join } from 'node:path'
import { usesClaude, type AgentId } from '../../shared/types'
import type { Extras } from '../commands'
import { quoteArg, which } from '../platform'
import { excludeInRepo, tracksFile } from '../git'
import { installMcpScript } from '../mcpscript'
import { LessonsHttp } from './http'
import { setAtomicRunner, writeAtomicPackage } from './atomic-package'
import { startGate } from './gate'
import { claudeHooks, claudePlugin, codexFlags, ENFORCEMENT, geminiHooks, mergeHooks, PI_EXTENSION, setEverywhere, type Everywhere, type Runner } from './hooks'
import type { Team } from './index'

/** What one session needs to get its own save_lesson / team_lessons server. */
export interface Who {
  sessionId: string
  agent: AgentId
  repoKey: string
  worktree: string
  /** This session's team, for the app to serve the tools itself when there is no `node`. */
  team?: Team
  /** This session's team: its own folder (config, outbox, cache) and id in the Teams registry. */
  teamDir: string
  teamId: string
}

const HINT =
  "AgentDeck rule: after you change this repository, and before you end your turn, call save_lesson or no_lesson. Save anything that cost you time to discover with save_lesson; a person reviews it first (Tools → Lesson review) and it reaches future sessions once approved. team_lessons reads what's already approved for a project. parallel_work shows who else is editing this repository, recall searches what earlier sessions found, and propose_tasks splits a big job into parallel sessions (a person approves); its sessions and yours then message each other with send_message and read_messages."

/**
 * The app's side of local lessons: the notes server every session starts (copied out of the app bundle to a plain
 * folder a `node` binary can read, since it cannot read an asar) and the flags that give each agent that server.
 * Unlike the knowledge vault, this has no setting and no opt-in: a session should always be able to suggest a
 * lesson to its own team, whichever backend that team uses (Personal, self-hosted or cloud).
 */
export class LessonsService {
  private readonly mcpDir: string
  private readonly http = new LessonsHttp()

  constructor(
    private readonly home: string,
    /** The built lessons-mcp.js. */
    private readonly script: string,
    private readonly findNode: () => Promise<string | null> = () => which('node')
  ) {
    this.mcpDir = join(home, 'mcp')
  }

  /** The server script in a folder `node` can read. Returns its path, or null when the build has none. */
  installScript(): string | null {
    return installMcpScript(this.script, this.mcpDir)
  }

  /** The hook script next to the server script, ready to run, or null. */
  private async runner(): Promise<Runner | null> {
    const script = installMcpScript(join(dirname(this.script), 'lessons-hook.js'), this.mcpDir)
    const node = await this.findNode()
    return script && node ? { node, script, home: this.home } : null
  }

  /** Puts the lesson hooks in (or out of) each agent's own settings, for sessions started outside AgentDeck. */
  async everywhere(on: boolean, env?: NodeJS.ProcessEnv, userHome?: string): Promise<Everywhere[]> {
    if (!on) {
      setAtomicRunner(this.home, null)
      return setEverywhere(null, env, userHome)
    }
    const runner = await this.runner()
    if (!runner) throw new Error('This needs Node.js on your PATH, to run the hooks.')
    setAtomicRunner(this.home, runner)
    writeAtomicPackage(this.home)
    return setEverywhere(runner, env, userHome)
  }

  /** The folder to import into Atomic Chat (atomic-package.ts), as this version writes it. */
  atomicPackage(): string {
    return writeAtomicPackage(this.home)
  }

  /** What Pi (Atomic Chat's agent) loads to follow the same rule, or null. */
  async pi(w: Who): Promise<Extras | null> {
    const runner = await this.runner()
    if (!runner) return null
    return { flags: this.piFlags(), hint: HINT, env: { ...this.env(w), AGENTDECK_HOOK_RUNNER: JSON.stringify(runner) } }
  }

  /** Writes the Pi extension and returns the flag that loads it. */
  private piFlags(): string {
    const file = join(this.mcpDir, 'pi-lessons.js')
    mkdirSync(this.mcpDir, { recursive: true })
    writeFileSync(file, PI_EXTENSION)
    return `-e ${quoteArg(file)}`
  }

  /** What tells the hooks whose session this is. */
  private env(w: Who): Record<string, string> {
    return { AGENTDECK_LESSONS: JSON.stringify({ repo: w.repoKey, teamDir: w.teamDir, teamId: w.teamId }) }
  }

  /**
   * What to add to this session's agent command so it has save_lesson / team_lessons and is held to the lesson rule
   * (hooks.ts), or null. Always on: there is no setting that turns this off.
   */
  async extras(w: Who): Promise<Extras | null> {
    if (ENFORCEMENT[w.agent] !== 'hooks') return null
    const script = this.installScript()
    const node = await this.findNode()
    if (!script || !node) return this.overHttp(w)
    const args = [script, '--home', this.home, '--team-dir', w.teamDir, '--team-id', w.teamId, '--repo', w.repoKey, '--agent', w.agent, '--session', w.sessionId]
    const runner = await this.runner()
    const env = this.env(w)
    if (w.agent === 'gemini') {
      // Gemini CLI has no flag for it: its project settings file lists the server and the hooks. Merged, never replaced, and kept out of git.
      if (!(await this.writeGeminiSettings(w.worktree, node, args, runner))) return null
      return { flags: '', hint: '', env }
    }
    if (w.agent === 'atomic') return { flags: '', hint: HINT, env, ...(await this.pi(w)), mcp: { 'agentdeck-lessons': { command: node, args } } }
    if (w.agent === 'codex') {
      const toml = (v: unknown) => JSON.stringify(v)
      const hooks = runner ? ` ${codexFlags(runner)}` : ''
      return {
        flags: `-c ${quoteArg(`mcp_servers.agentdeck-lessons.command=${toml(node)}`)} -c ${quoteArg(`mcp_servers.agentdeck-lessons.args=${toml(args)}`)}${hooks}`,
        hint: HINT,
        env
      }
    }
    const file = this.sessionFile(w.sessionId)
    writeFileSync(file, JSON.stringify({ mcpServers: { 'agentdeck-lessons': { command: node, args } } }, null, 2))
    const plugin = runner ? ` ${claudePlugin(join(this.mcpDir, 'claude-plugin'), claudeHooks(runner))}` : ''
    return { flags: `--mcp-config ${quoteArg(file)}${plugin}`, hint: HINT, env }
  }

  /** No `node` on this machine (Claude Code's native installer brings none): the app serves the tools itself. */
  private async overHttp(w: Who): Promise<Extras | null> {
    if ((!usesClaude(w.agent) && w.agent !== 'atomic') || !w.team) return null
    const server = await this.http.register(w.team, { repo: w.repoKey, agent: w.agent, session: w.sessionId })
    if (w.agent === 'atomic') {
      startGate(w.teamDir, w.sessionId, w.worktree)
      const stop = { url: server.url.replace(/\/mcp$/, '/stop'), headers: server.headers }
      return { flags: this.piFlags(), hint: HINT, env: { AGENTDECK_STOP: JSON.stringify(stop) }, mcp: { 'agentdeck-lessons': { type: 'http', ...server } } }
    }
    const file = this.sessionFile(w.sessionId)
    // The file holds this session's token: for this user only.
    writeFileSync(file, JSON.stringify({ mcpServers: { 'agentdeck-lessons': { type: 'http', ...server } } }, null, 2), { mode: 0o600 })
    chmodSync(file, 0o600)
    // Without node: the lessons are the file AgentDeck keeps in the worktree, and the app itself answers the Stop hook.
    startGate(w.teamDir, w.sessionId, w.worktree)
    const hooks = {
      SessionStart: [{ hooks: [{ type: 'command', command: 'cat "$AGENTDECK_CONTEXT/LEARNINGS.md"' }] }],
      Stop: [{ hooks: [{ type: 'http', url: server.url.replace(/\/mcp$/, '/stop'), headers: server.headers, timeout: 30 }] }]
    }
    const plugin = claudePlugin(join(this.mcpDir, 'lessons', w.sessionId.replace(/[^\w-]/g, '')), hooks)
    return { flags: `--mcp-config ${quoteArg(file)} ${plugin}`, hint: HINT }
  }

  private sessionFile(sessionId: string): string {
    const file = join(this.mcpDir, 'lessons', `${sessionId.replace(/[^\w-]/g, '')}.json`)
    mkdirSync(dirname(file), { recursive: true })
    return file
  }

  /** Merges this session's server into .gemini/settings.json under its own key, keeping whatever else (incl. the knowledge vault's own key) is already there. */
  private async writeGeminiSettings(worktree: string, node: string, args: string[], runner: Runner | null): Promise<boolean> {
    const file = join(worktree, '.gemini', 'settings.json')
    if (!staysInside(worktree, file)) return false // the repository links it somewhere else
    if (await tracksFile(worktree, '.gemini/settings.json')) return false // this computer's paths would end up in a commit
    let cfg: { mcpServers?: Record<string, unknown>; hooks?: unknown } = {}
    try {
      cfg = JSON.parse(readFileSync(file, 'utf8')) as typeof cfg
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false // hand-written and not JSON: leave it alone
    }
    cfg.mcpServers = { ...(cfg.mcpServers ?? {}), 'agentdeck-lessons': { command: node, args } }
    if (runner) cfg.hooks = mergeHooks(cfg.hooks, geminiHooks(runner))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(cfg, null, 2))
    await excludeInRepo(worktree, '/.gemini/settings.json').catch(() => undefined)
    return true
  }
}
