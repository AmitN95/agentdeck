import type { ChildProcess } from 'node:child_process'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SshTunnel } from './ssh'

// A stand-in for ssh: something answers on the forwarded port, and ssh either says its session started or gives up.
describe.skipIf(process.platform === 'win32')('the SSH tunnel', () => {
  const path = process.env.PATH
  afterEach(() => void (process.env.PATH = path))

  const fakeSsh = (after: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'agentdeck-ssh-'))
    const script = `#!${process.execPath}
const port = Number(process.argv[process.argv.indexOf('-L') + 1].split(':')[1])
require('node:net').createServer((c) => c.end()).listen(port, '127.0.0.1', () => { ${after} })
`
    writeFileSync(join(dir, 'ssh'), script)
    chmodSync(join(dir, 'ssh'), 0o755)
    process.env.PATH = `${dir}${delimiter}${path}`
  }

  it('is not up just because something answers on its port', async () => {
    fakeSsh(`setTimeout(() => { console.error('bind [127.0.0.1]:' + port + ': Address already in use\\nCould not request local forwarding.'); process.exit(255) }, 600)`)
    await expect(new SshTunnel({ host: 'studio' }).url()).rejects.toThrow(/Address already in use/)
  })

  it('is up once ssh says its session started', async () => {
    fakeSsh(`console.error('debug1: Entering interactive session.')`)
    const tunnel = new SshTunnel({ host: 'studio' })
    await expect(tunnel.url()).resolves.toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    tunnel.close()
  })

  it('opens again after ssh was ended from outside', async () => {
    fakeSsh(`console.error('debug1: Entering interactive session.')`)
    const tunnel = new SshTunnel({ host: 'studio' })
    const first = await tunnel.url()
    const { proc } = tunnel as unknown as { proc: ChildProcess }
    proc.kill('SIGKILL')
    await vi.waitFor(() => expect(proc.signalCode).toBe('SIGKILL'))
    expect(await tunnel.url()).not.toBe(first)
    tunnel.close()
  })

  it('leaves no ssh behind when it is closed while opening', async () => {
    fakeSsh('')
    const tunnel = new SshTunnel({ host: 'studio' })
    const opening = tunnel.url().catch((e: Error) => e.message)
    const held = tunnel as unknown as { opening?: ChildProcess }
    await vi.waitFor(() => expect(held.opening).toBeTruthy())
    const p = held.opening!
    tunnel.close()
    await vi.waitFor(() => expect(p.signalCode).toBe('SIGTERM'))
    expect(typeof (await opening)).toBe('string')
  })
})
