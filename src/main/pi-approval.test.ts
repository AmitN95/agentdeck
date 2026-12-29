import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { awaitingChoice } from './handoff'
import { PI_APPROVAL } from './pi-approval'

type Handler = (e: { toolName: string; input: Record<string, unknown> }, ctx: unknown) => Promise<{ block: boolean } | undefined>
const root = mkdtempSync(join(tmpdir(), 'pi-approval-'))
const cwd = join(root, 'worktree')
let load: () => Handler

beforeAll(async () => {
  mkdirSync(cwd)
  mkdirSync(join(root, 'outside'))
  symlinkSync(join(root, 'outside'), join(cwd, 'link'), 'junction')
  writeFileSync(join(root, 'gate.mjs'), PI_APPROVAL)
  const mod = (await import(pathToFileURL(join(root, 'gate.mjs')).href)) as { default: (pi: unknown) => void }
  load = () => {
    let handler!: Handler
    mod.default({ on: (_: string, h: Handler) => (handler = h) })
    return handler
  }
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const ui = (answer?: string) => ({ cwd, hasUI: true, ui: { select: vi.fn(async (_title: string, _options: string[]) => answer) } })
const bash = (command: string) => ({ toolName: 'bash', input: { command } })
const write = (path: string) => ({ toolName: 'write', input: { path } })

describe('Pi approval', () => {
  it('asks before a command, and refuses it unless you allow it', async () => {
    const gate = load()
    for (const answer of ['No', undefined]) expect(await gate(bash('rm -rf /'), ui(answer))).toMatchObject({ block: true })
    const ctx = ui('Allow once')
    expect(await gate(bash('ls\u001b[2K'), ctx)).toBeUndefined()
    expect(ctx.ui.select.mock.calls[0]![0]).toBe('Run this command?\n\nls?[2K')
    expect(await gate(bash('ls'), ui('No'))).toMatchObject({ block: true })
    expect(await gate(bash('ls'), { cwd, hasUI: false })).toMatchObject({ block: true })
  })

  it('stops asking about commands once you allow them for the session, but not about files elsewhere', async () => {
    const gate = load()
    await gate(bash('npm test'), ui('Allow all commands in this session'))
    expect(await gate(bash('npm test'), ui('No'))).toBeUndefined()
    expect(await gate(write('/etc/hosts'), ui('No'))).toMatchObject({ block: true })
  })

  it('lets it read and change the worktree, and asks about anything that leads out of it', async () => {
    const gate = load()
    for (const ok of [{ toolName: 'read', input: { path: '/etc/hosts' } }, write('src/new.ts'), write(join(cwd, 'a.ts'))]) expect(await gate(ok, ui('No'))).toBeUndefined()
    for (const path of ['../x', 'link/x', '~/x', '@/etc/hosts', join(root, 'outside', 'x')]) expect(await gate(write(path), ui('No'))).toMatchObject({ block: true })
  })

  it('is a prompt a handoff dismisses rather than types into', () => {
    expect(awaitingChoice('Run this command?\n\n  ls\n\n→ Allow once\n  Allow all commands in this session\n  No')).toBe(true)
  })
})
