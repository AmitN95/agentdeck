import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { APP_ID, downloadFile, pickFile, replaceableBundle, stillWhole, SWAP_SCRIPT, swapAfterQuit, unpackMac, updateNote } from './self-update'

const temp = () => mkdtempSync(join(tmpdir(), 'agentdeck-su-'))
const files = ['AgentDeck-mac-arm64.zip', 'AgentDeck-mac-x64.zip', 'AgentDeck-mac-arm64.dmg', 'AgentDeck-linux-amd64.deb'].map((url) => ({ url, sha512: 'x' }))
const unix = process.platform !== 'win32'
// How swapAfterQuit hands the script its paths.
const paths = (pid: string, next: string, app: string, note: string, more: NodeJS.ProcessEnv) => ({ ...process.env, ADK_PID: pid, ADK_NEW: next, ADK_APP: app, ADK_NOTE: note, ...more })

describe('choosing and fetching the file', () => {
  it('takes this chip’s zip or the deb, and never a path', () => {
    expect(pickFile(files, 'mac', 'x64')?.url).toBe('AgentDeck-mac-x64.zip')
    expect(pickFile(files, 'deb', 'x64')?.url).toBe('AgentDeck-linux-amd64.deb')
    expect(pickFile([{ url: '../../evil-arm64.zip', sha512: 'x' }], 'mac', 'arm64')).toBeUndefined()
  })

  it('keeps a download only when its sha512 matches', async () => {
    const body = 'the app'
    const sha512 = createHash('sha512').update(body).digest('base64')
    const get = vi.fn(async () => new Response(body, { headers: { 'content-length': String(body.length) } })) as unknown as typeof fetch
    const seen: number[] = []
    const path = await downloadFile('1.2.0', { url: 'a.zip', sha512 }, temp(), (n) => seen.push(n), get)
    expect(readFileSync(path, 'utf8')).toBe(body)
    expect(seen.at(-1)).toBe(100)
    expect(vi.mocked(get).mock.calls[0][0]).toContain('/releases/download/v1.2.0/a.zip')
    const dir = temp()
    await expect(downloadFile('1.2.0', { url: 'a.zip', sha512: 'wrong' }, dir, () => {}, get)).rejects.toThrow('checksum')
    expect(existsSync(join(dir, 'a.zip'))).toBe(false)
    await expect(downloadFile('1.2.0', { url: 'a.zip', sha512 }, dir, () => {}, async () => new Response(null, { status: 404 }))).rejects.toThrow('404')
  })

  it('accepts only an intact AgentDeck', async () => {
    const exec = (id: string) => vi.fn(async () => ({ stdout: `${id}\n`, stderr: '' })) as never
    expect(await unpackMac('/z.zip', exec(APP_ID))).toMatch(/AgentDeck\.app$/)
    await expect(unpackMac('/z.zip', exec('com.other'))).rejects.toThrow('not AgentDeck')
  })

  it('leaves nothing behind when unpacking or a check fails', async () => {
    const left = () => readdirSync(tmpdir()).filter((n) => n.startsWith('agentdeck-update-')).length
    const before = left()
    const failing = (tool: string) => vi.fn(async (cmd: string) => (cmd === tool ? Promise.reject(new Error(`${tool} failed`)) : { stdout: APP_ID, stderr: '' })) as never
    for (const tool of ['ditto', 'codesign', 'plutil']) await expect(unpackMac('/z.zip', failing(tool))).rejects.toThrow(`${tool} failed`)
    expect(left()).toBe(before)
  })
})

describe.skipIf(!unix)('replacing the app', () => {
  const app = (name: string, content: string) => {
    const bundle = join(temp(), name)
    mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(bundle, 'Contents', 'MacOS', 'AgentDeck'), content)
    return bundle
  }

  it('only where it can', () => {
    const bundle = app('AgentDeck.app', 'x')
    expect(replaceableBundle(join(bundle, 'Contents/MacOS/AgentDeck'))).toBe(bundle)
    expect(replaceableBundle('/Volumes/AgentDeck/AgentDeck.app/Contents/MacOS/AgentDeck')).toBeNull()
    expect(replaceableBundle('/usr/bin/node')).toBeNull()
    expect(replaceableBundle('/nowhere/AgentDeck.app/Contents/MacOS/AgentDeck')).toBeNull()
  })

  it('swaps after the old process is gone, and keeps the old one if the new is missing', () => {
    const run = (next: string, current: string) => spawnSync('/bin/sh', ['-c', SWAP_SCRIPT], { env: paths('999999', next, current, '', { OPEN: 'true' }) })
    const current = app('AgentDeck.app', 'old')
    run(app('AgentDeck.app', 'new'), current)
    expect(readFileSync(join(current, 'Contents/MacOS/AgentDeck'), 'utf8')).toBe('new')
    run(join(temp(), 'missing.app'), current)
    expect(readFileSync(join(current, 'Contents/MacOS/AgentDeck'), 'utf8')).toBe('new')
    expect(existsSync(`${current}.previous`)).toBe(false)
    // The person hears about it at the next start, once.
    const note = join(temp(), 'update-failed')
    const next = join(mkdtempSync(join(tmpdir(), 'agentdeck-update-')), 'AgentDeck.app')
    mkdirSync(next)
    const stuck = spawnSync('/bin/sh', ['-c', SWAP_SCRIPT], { env: paths(String(process.pid), next, current, note, { OPEN: 'true', TRIES: '1' }) })
    expect(stuck.status).toBe(1)
    expect(existsSync(next)).toBe(false)
    expect(updateNote(note)).toContain('took too long to quit')
    expect(updateNote(note)).toBeNull()
    spawnSync('/bin/sh', ['-c', SWAP_SCRIPT], { env: paths('999999', join(temp(), 'missing.app'), current, note, { OPEN: 'true' }) })
    expect(updateNote(note)).toContain('still have the old one')
    // Detached: it outlives the app that started it.
    expect(() => swapAfterQuit('/nonexistent', '/nonexistent', '', 999999)).not.toThrow()
  })
})

it('looks at an unpacked update again before it is used', async () => {
  const seen: string[][] = []
  expect(await stillWhole('/x.app', (async (...a: [string, string[]]) => (seen.push([a[0], ...a[1]]), {})) as never)).toBe(true)
  expect(seen).toEqual([['codesign', '--verify', '--deep', '--strict', '/x.app']])
  expect(await stillWhole('/x.app', (async () => Promise.reject(new Error('a sealed resource is missing'))) as never)).toBe(false)
})
