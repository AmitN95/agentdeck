import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { copyServer, remote } from './ssh'
import { updatable, updateServer } from './update-server'

const dir = (env = 'PORT=8787\nBIND=0.0.0.0\n') => {
  const d = mkdtempSync(join(tmpdir(), 'adk-upd-'))
  writeFileSync(join(d, '.env'), env)
  writeFileSync(join(d, 'upgrade.sh'), '')
  return d
}
const local = { backend: 'selfhosted' as const, url: 'http://127.0.0.1:8787' }

describe('updating a team server from the app', () => {
  it('is offered only for one this app set up', () => {
    expect(updatable(local, dir())).toBe('local')
    expect(updatable(local, dir(''))).toBe('local')
    expect(updatable({ ...local, url: 'http://127.0.0.1:9000' }, dir())).toBeNull()
    expect(updatable({ ...local, url: 'https://team.example.com' }, dir())).toBeNull()
    expect(updatable(local, '/nowhere')).toBeNull()
    expect(updatable({ backend: 'local' }, dir())).toBeNull()
    expect(updatable({ ...local, ssh: { host: 'studio' } }, dir())).toBe('remote')
  })

  it('runs the server’s own script, which keeps its settings and backs it up first', async () => {
    const run = vi.fn(async () => undefined)
    const at = dir()
    await updateServer(local, at, run, undefined, 'darwin')
    expect(run).toHaveBeenCalledWith('bash upgrade.sh --no-pull', at, 900_000)
    const ssh = vi.fn(async () => undefined)
    await updateServer({ ...local, ssh: { host: 'studio' } }, at, run, ssh)
    expect(ssh).toHaveBeenCalledWith(at, { host: 'studio' })
  })

  it('says why it did not', async () => {
    await expect(updateServer({ ...local, url: 'https://x.test' }, dir())).rejects.toThrow('not set up by AgentDeck')
    await expect(updateServer(local, dir(), async () => Promise.reject({ stderr: 'a\nb\nc\nnot running\n' }), undefined, 'linux')).rejects.toThrow('b c not running')
    await expect(updateServer(local, dir(), undefined, undefined, 'win32')).rejects.toThrow('Unix shell')
    const bare = mkdtempSync(join(tmpdir(), 'adk-upd-'))
    writeFileSync(join(bare, '.env'), 'PORT=8787\n')
    await expect(updateServer(local, bare, undefined, undefined, 'linux')).rejects.toThrow('not found')
  })

  it('names the folder in the way back, on this computer and on another', async () => {
    const said = 'one\ntwo\n\nThe new server did not come up. Your data is safe in /b.sql\nGo back:  docker tag agentdeck-server:before-upgrade "$(docker compose config --images server)"\n'
    const at = dir()
    const back = (folder: string) => `Your data is safe in /b.sql Go back:  cd ${folder} && docker tag agentdeck-server:before-upgrade agentdeck-server && docker compose -p agentdeck up -d --no-build server`
    await expect(updateServer(local, at, async () => Promise.reject({ stderr: said }), undefined, 'linux')).rejects.toThrow(back(`"${at}"`))
    const remote = { ...local, ssh: { host: 'studio' } }
    await expect(updateServer(remote, at, undefined, async () => Promise.reject(new Error(said)))).rejects.toThrow(back('~/agentdeck-server'))
    await expect(updateServer(remote, at, undefined, async () => Promise.reject(new Error('SSH refused the login.')))).rejects.toThrow(/^SSH refused the login\.$/)
  })

  it('says that an update it stopped waiting for may still be going on', async () => {
    await expect(updateServer(local, dir(), async () => Promise.reject({ killed: true, stderr: 'x' }), undefined, 'linux')).rejects.toThrow('may still be going on')
  })

  it.skipIf(process.platform === 'win32')('says the same of a command on another computer', async () => {
    const bin = mkdtempSync(join(tmpdir(), 'adk-bin-'))
    writeFileSync(join(bin, 'ssh'), '#!/bin/sh\nexec sleep 20\n', { mode: 0o755 })
    vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`)
    await expect(remote({ host: 'studio' }, 'true', undefined, 200).finally(() => vi.unstubAllEnvs())).rejects.toThrow('may still be working on it')
  })

  // The stand-in for ssh keeps what it is sent.
  it.skipIf(process.platform === 'win32')('never sends copies of secrets or database backups to the other computer', async () => {
    const bin = mkdtempSync(join(tmpdir(), 'adk-bin-'))
    const from = mkdtempSync(join(tmpdir(), 'adk-srv-'))
    const got = join(bin, 'got.tgz')
    writeFileSync(join(bin, 'ssh'), `#!/bin/sh\ncat > '${got}'\n`, { mode: 0o755 })
    for (const f of ['.env', '.env.bak', 'agentdeck-team-20261230.sql', 'team.dump', 'schema.sql', 'upgrade.sh']) writeFileSync(join(from, f), 'x')
    vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`)
    await copyServer(from, { host: 'studio' }).finally(() => vi.unstubAllEnvs())
    const names = execFileSync('tar', ['-tzf', got]).toString().split('\n').map((n) => n.replace(/^\.\//, '')).filter(Boolean)
    expect(names.sort()).toEqual(['schema.sql', 'upgrade.sh'])
  })
})
