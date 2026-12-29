import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { piDir } from './pi'

/**
 * Removes what was written outside the worktree to start a session's agent and holds keys or server tokens: its MCP
 * files and Pi's model settings. Starting the session again writes them anew; saved conversations stay.
 */
export function removeSessionFiles(home: string, sessionId: string, worktree: string): void {
  const id = sessionId.replace(/[^\w-]/g, '')
  const pi = piDir(worktree)
  const files = [join(pi, 'models.json'), join(pi, 'mcp.json')]
  // Without an id there is no folder of this session's to name.
  if (id) files.push(join(home, 'mcp', 'sessions', `${id}.json`), join(home, 'mcp', 'lessons', `${id}.json`), join(home, 'mcp', 'lessons', id))
  for (const f of files) rmSync(f, { recursive: true, force: true })
}
