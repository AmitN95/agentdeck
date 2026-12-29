import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'

const NAME = 'NoDefaultCurrentDirectoryInExePath'
const load = async (before?: string) => {
  vi.resetModules()
  vi.stubEnv(NAME, before)
  return (await import('./safe-path')).userEnv
}
afterEach(() => vi.unstubAllEnvs())

it('keeps Windows from running a program found in the current folder, without changing your terminals', async () => {
  const userEnv = await load()
  expect(process.env[NAME]).toBe('1')
  expect(userEnv()[NAME]).toBeUndefined()
})

it('leaves your own setting in your terminals', async () => {
  expect((await load('1'))()[NAME]).toBe('1')
})

it.each(['index.ts', 'team/hook-main.ts', 'team/mcp-main.ts', 'knowledge/mcp-main.ts'])('%s loads it before anything else', (file) => {
  const first = readFileSync(new URL(file, import.meta.url), 'utf8').split('\n').find((l) => l.startsWith('import '))
  expect(first).toMatch(/^import '\.\.?\/safe-path'$/)
})
