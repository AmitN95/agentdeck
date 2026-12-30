import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TeamConfig } from '../../shared/types'
import { runInShell } from '../platform'
import { updateRemoteServer } from './ssh'

/** How this app can update a team's server: one it runs on this computer, or one it set up over SSH. null: not from here. */
export function updatable(config: Pick<TeamConfig, 'backend' | 'url' | 'ssh'>, serverDir: string): 'local' | 'remote' | null {
  if (config.backend !== 'selfhosted') return null
  if (config.ssh) return 'remote'
  const port = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)\/?$/.exec(config.url ?? '')?.[1]
  if (!port) return null
  try {
    return (/^PORT=(\d+)/m.exec(readFileSync(join(serverDir, '.env'), 'utf8'))?.[1] ?? '8787') === port ? 'local' : null
  } catch {
    return null
  }
}

/** Why an update failed, with the way back as a command that works from any folder. */
export function failed(output: string, dir: string): string {
  const why = output.replace(/^Go back:.*/ms, '').split('\n').filter((l) => l.trim()).slice(-3).join(' ').replace(/\s*Go back:.*$/, '').trim()
  const project = /([\w.-]+)-server:before-upgrade/.exec(output)?.[1]
  return `The server was not updated: ${why}${project ? ` Go back:  cd ${dir} && docker tag ${project}-server:before-upgrade ${project}-server && docker compose -p ${project} up -d --no-build server` : ''}`
}

/**
 * Updates a server this app set up: its own script backs the database up, rebuilds and restarts it, and says how to go
 * back. Its settings (.env: who can reach it, the tokens) and its data stay as they are.
 */
export async function updateServer(
  config: Pick<TeamConfig, 'backend' | 'url' | 'ssh'>,
  serverDir: string,
  run: (command: string, cwd: string, timeout: number) => Promise<unknown> = runInShell,
  overSsh: typeof updateRemoteServer = updateRemoteServer,
  platform = process.platform
): Promise<void> {
  const how = updatable(config, serverDir)
  if (!how) throw new Error('This server was not set up by AgentDeck on this computer. Whoever runs it updates it.')
  if (how === 'remote')
    return overSsh(serverDir, config.ssh!).catch((e: Error) => {
      throw /before-upgrade/.test(e.message) ? new Error(`On ${config.ssh!.host}: ${failed(e.message, '~/agentdeck-server')}`) : e
    })
  if (platform === 'win32') throw new Error('The update script needs a Unix shell. In WSL or Git Bash, run upgrade.sh in ' + serverDir)
  if (!existsSync(join(serverDir, 'upgrade.sh'))) throw new Error(`Server files not found in ${serverDir}`)
  await run('bash upgrade.sh --no-pull', serverDir, 900_000).catch((e: { stderr?: string; message?: string; killed?: boolean }) => {
    // Only the wait ends: Docker goes on with what it was told.
    if (e.killed) throw new Error('The update is taking longer than 15 minutes and may still be going on. Look at this window again later, before you try once more.')
    throw new Error(failed(e.stderr || e.message || '', `"${serverDir}"`))
  })
}
