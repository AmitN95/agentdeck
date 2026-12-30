import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GIT_FILE, gitBackup, githubPublic, isGitRepo, whereTo } from './gitbackup'

const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()
const backup = (at: string, lesson: string) => `# AgentDeck lessons\nformat: agentdeck-lessons\nexported: ${at}\n\n- ${lesson}\n`
const github = (isPrivate: boolean | 'missing') =>
  (async () => (isPrivate === 'missing' ? new Response('{}', { status: 404 }) : new Response(JSON.stringify({ private: isPrivate })))) as unknown as typeof fetch

function repos() {
  const root = mkdtempSync(join(tmpdir(), 'gb-'))
  const origin = join(root, 'origin.git')
  const dir = join(root, 'backups')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  sh(dir, 'config', 'commit.gpgsign', 'false')
  sh(dir, 'remote', 'add', 'origin', origin)
  return { root, origin, dir }
}

describe('backups versioned with git', () => {
  it('commits when something changed, skips when only the time did, and pushes', async () => {
    const { dir, origin } = repos()
    expect(await isGitRepo(dir)).toBe(true)
    const a = await gitBackup(dir, backup('2026-12-01', 'one'), 'backup 1', github(false))
    expect(a).toMatchObject({ committed: true, pushed: true })
    const same = await gitBackup(dir, backup('2026-12-02', 'one'), 'backup 2', github(false))
    expect(same).toMatchObject({ committed: false, note: 'Nothing changed since the last version.' })
    await gitBackup(dir, backup('2026-12-03', 'two'), 'backup 3', github(false))
    expect(sh(origin, 'log', '--format=%s', 'main').trim().split('\n')).toEqual(['backup 3', 'backup 1'])
    expect(readFileSync(join(dir, GIT_FILE), 'utf8')).toContain('- two')
    // No identity configured: AgentDeck's is used rather than failing.
    expect(sh(dir, 'log', '-1', '--format=%an')).toBeTruthy()
  })

  it('never pushes to a public GitHub repository', async () => {
    const { dir, origin } = repos()
    sh(dir, 'remote', 'set-url', 'origin', 'git@github.com:acme/backups.git')
    sh(dir, 'remote', 'set-url', '--push', 'origin', origin)
    const r = await gitBackup(dir, backup('2026-12-01', 'one'), 'backup', github(false))
    expect(r).toMatchObject({ committed: true, pushed: false })
    expect(r.note).toMatch(/public/)
    expect(() => sh(origin, 'log', 'main')).toThrow()
  })

  it('knows GitHub under every name it goes by, and stops when it cannot tell', async () => {
    const ssh = async (host: string) => ({ 'gh-work': 'github.com', 'git.acme.dev': 'git.acme.dev', 'github.com': 'github.com', 'ssh.github.com': 'ssh.github.com' })[host] ?? null
    for (const url of ['https://github.com/o/r', 'https://www.github.com/o/r.git', 'https://user:pw@GitHub.com/o/r/', 'ssh://git@ssh.github.com:443/o/r.git', 'git@github.com:o/r.git', 'github.com:o/r.git', 'git@gh-work:o/r', 'gh-work:/o/r.git', 'git+ssh://git@gh-work/o/r'])
      expect(await whereTo(url, ssh), url).toEqual({ github: 'o/r' })
    for (const url of ['https://gitlab.com/o/r', 'git@git.acme.dev:o/r.git', '/srv/backups.git', '../origin.git', 'C:\\backups\\origin', 'file:///srv/x', './a:b/c'])
      expect(await whereTo(url, ssh), url).toBe('elsewhere')
    for (const url of ['git@nobody-knows:o/r', 'git@-oProxyCommand=x:o/r', 'https://github.com/o']) expect(await whereTo(url, ssh), url).toBeNull()
    // A gist can be public, and a single letter can be a name in your SSH settings; on Windows it is a drive.
    for (const url of ['git@gist.github.com:0a1b.git', 'https://gist.github.com/0a1b.git']) expect(await whereTo(url, async (h) => h), url).toBeNull()
    expect(await whereTo('g:o/r', async () => 'github.com', 'darwin')).toEqual({ github: 'o/r' })
    expect(await whereTo('g:o/r', async () => 'github.com', 'win32')).toBe('elsewhere')
    // The real ssh, on a name your settings do not mention.
    expect(await whereTo('git@github.com:o/r.git')).toEqual({ github: 'o/r' })
  })

  it('looks at every address a push goes to, and does not push to one it cannot place', async () => {
    const { dir, origin } = repos()
    sh(dir, 'remote', 'set-url', '--add', '--push', 'origin', origin)
    sh(dir, 'remote', 'set-url', '--add', '--push', 'origin', 'git@gh-work:acme/public.git')
    const a = await gitBackup(dir, backup('2026-12-01', 'one'), 'backup', github(false), async () => 'github.com')
    expect(a.note).toContain('is public')
    const b = await gitBackup(dir, backup('2026-12-01', 'one'), 'backup', github(false), async () => null)
    expect(b).toMatchObject({ pushed: false })
    expect(b.note).toContain('could not tell where origin leads')
    expect(() => sh(origin, 'log', 'main')).toThrow()
  })

  it('reads visibility from GitHub: a private repository is a 404 there', async () => {
    expect(await githubPublic('https://github.com/acme/x', github('missing'))).toBe(false)
    expect(await githubPublic('git@github.com:acme/x.git', github(false))).toBe(true)
    expect(await githubPublic('git@gitlab.com:acme/x.git', github(false))).toBeNull()
    expect(await isGitRepo(tmpdir())).toBe(false)
  })
})
