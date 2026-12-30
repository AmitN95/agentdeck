// @vitest-environment node
// The server's own scripts, with a stand-in for Docker: what they write, refuse and say.
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A copy of the folders the scripts need, and a `docker` that writes down what it was asked and answers a version. */
function folder({ openssl = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'agentdeck-scripts-'))
  for (const dir of ['server', 'deploy']) mkdirSync(join(root, dir))
  for (const f of ['setup.sh', 'upgrade.sh', 'backup.sh', 'restore.sh', 'docker-compose.yml', 'package.json']) cpSync(resolve('server', f), join(root, 'server', f))
  for (const f of ['preflight.sh', 'invite.mjs', 'previous.mjs']) if (existsSync(resolve('deploy', f))) cpSync(resolve('deploy', f), join(root, 'deploy', f))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  const tool = (name: string, text: string) => (writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`), chmodSync(join(bin, name), 0o755))
  // The version of these files; the server that runs is 1.0.0.
  const files = (version: string) => writeFileSync(join(root, 'server', 'package.json'), `{\n  "name": "x",\n  "version": "${version}",\n  "private": true\n}\n`)
  tool(
    'docker',
    `echo "PORT=$PORT TEAM_NAME=$TEAM_NAME $*" >> "${root}/asked"
case "$*" in
  *"node -p"*) echo 1.0.0 ;;
  *"ps -q server"*) echo abc ;;
  inspect*) echo sha256:abc ;;
  *pg_dump*) echo "-- PostgreSQL database dump complete" ;;
  *"psql -q"*) cat > "${root}/restored" ;;
esac
exit 0`
  )
  if (openssl) tool('openssl', openssl)
  const run = (script: string, args: string[] = [], env: object = {}) => {
    const r = spawnSync('bash', [join(root, 'server', script), ...args], { encoding: 'utf8', input: '', cwd: root, env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, ...env } as never })
    return { status: r.status, out: r.stdout + r.stderr }
  }
  const env = () => readFileSync(join(root, 'server', '.env'), 'utf8')
  const code = (out: string) => JSON.parse(Buffer.from(/adk1_([\w-]+)/.exec(out)![1], 'base64url').toString()) as { u: string; t: string; n: string }
  return { root, files, run, env, code, asked: () => readFileSync(join(root, 'asked'), 'utf8') }
}

describe('setup.sh', () => {
  it('keeps a team name as it was typed, also with # and $', () => {
    const f = folder()
    const { status, out } = f.run('setup.sh', ['First #1 "$HOME" team'])
    expect(status, out).toBe(0)
    expect(f.env()).toContain('TEAM_NAME="First #1 \\"\\$HOME\\" team"')
    expect(f.code(out).n).toBe('First #1 "$HOME" team')
    // The same after a second run, which reads it back.
    expect(f.code(f.run('setup.sh').out)).toEqual(f.code(out))
  })

  it('does not hand out one server’s code for another', () => {
    const f = folder()
    const first = f.env
    f.run('setup.sh', ['First'])
    const before = first()
    const second = f.run('setup.sh', ['Test team'], { AGENTDECK_PROJECT: 'agentdeck-test', PORT: '8790' })
    expect(second.status).toBe(1)
    expect(second.out).toContain("is the server 'agentdeck'")
    expect(second.out).not.toContain('adk1_')
    expect(first()).toBe(before)
    // In a copy of its own it works, and keeps its port when run without one.
    const own = folder()
    const made = own.run('setup.sh', ['Test team'], { AGENTDECK_PROJECT: 'agentdeck-test', PORT: '8790' })
    expect(own.code(made.out)).toMatchObject({ u: 'http://127.0.0.1:8790', n: 'Test team' })
    expect(own.code(own.run('setup.sh', [], { AGENTDECK_PROJECT: 'agentdeck-test' }).out).u).toBe('http://127.0.0.1:8790')
  })

  it('lets .env decide, not a variable of the same name in the shell', () => {
    const f = folder()
    f.run('setup.sh', ['First'], { TEAM_NAME: 'Other' })
    expect(f.asked()).toContain('PORT= TEAM_NAME= compose -p agentdeck up')
  })

  it('takes over a .env from before the project was written in it', () => {
    const f = folder()
    writeFileSync(join(f.root, 'server', '.env'), 'TEAM_TOKEN=tok\nPOSTGRES_PASSWORD=p\nPORT=8787\nTEAM_NAME=Old team\nBIND=127.0.0.1\n')
    const { status, out } = f.run('setup.sh')
    expect(status, out).toBe(0)
    expect(f.code(out)).toMatchObject({ n: 'Old team', t: 'tok' })
    expect(f.env()).toContain('AGENTDECK_PROJECT=agentdeck\n')
  })

  it('writes nothing when it cannot make a token', () => {
    const f = folder({ openssl: 'exit 0' })
    expect(f.run('setup.sh').status).toBe(1)
    expect(existsSync(join(f.root, 'server', '.env'))).toBe(false)
  })
})

describe('upgrade.sh', () => {
  const env = 'TEAM_TOKEN=t\nAGENTDECK_PROJECT=agentdeck-test\n'
  it('says when nothing newer was there to install, and picks this folder’s server', () => {
    const f = folder()
    f.files('1.0.0')
    writeFileSync(join(f.root, 'server', '.env'), env)
    const { out } = f.run('upgrade.sh')
    expect(out).toContain('not a clone of AgentDeck')
    expect(out).toContain('Still on version 1.0.0')
    expect(out).not.toContain('Updated to')
    expect(f.asked()).toContain('-p agentdeck-test ')
  })

  it('says what it updated to', () => {
    const f = folder()
    f.files('2.0.0')
    writeFileSync(join(f.root, 'server', '.env'), env)
    const { out } = f.run('upgrade.sh', ['--no-pull'])
    expect(out).toContain('Updated to 2.0.0')
    expect(out).not.toContain('not a clone')
  })

  it('does not pull a repository that merely holds a copy of this folder', () => {
    const f = folder()
    writeFileSync(join(f.root, 'server', '.env'), env)
    execFileSync('git', ['init', '-q', f.root])
    expect(f.run('upgrade.sh').out).toContain('not a clone of AgentDeck')
  })
})

it('restore.sh clears the tables of now first, and only the further teams that are in the file', () => {
  const f = folder()
  const file = join(f.root, 'b.sql')
  writeFileSync(file, 'CREATE SCHEMA team_a;\nselect 1;\n-- PostgreSQL database dump complete\n')
  const { status, out } = f.run('restore.sh', [file])
  expect(status, out).toBe(0)
  const sql = readFileSync(join(f.root, 'restored'), 'utf8')
  expect(sql.indexOf('drop table if exists')).toBeGreaterThan(-1)
  expect(sql.match(/drop schema.*/g)).toEqual(['drop schema if exists team_a cascade;'])
  expect(sql.indexOf('drop schema')).toBeLessThan(sql.indexOf('CREATE SCHEMA'))
})
