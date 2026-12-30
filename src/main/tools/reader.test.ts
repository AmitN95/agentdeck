import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { codexFiles } from './reader'

afterEach(() => vi.unstubAllEnvs())

it('finds a session’s Codex files past one it cannot read, without opening days before it began', () => {
  const home = mkdtempSync(join(tmpdir(), 'adk-codex-'))
  vi.stubEnv('CODEX_HOME', home)
  const put = (day: string, name: string) => {
    const dir = join(home, 'sessions', ...day.split('-'))
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `rollout-${name}.jsonl`)
    writeFileSync(file, `{"cwd":"/work/tree"}\n`)
    return file
  }
  const since = Date.UTC(2026, 5, 15, 12)
  const good = put('2026-06-15', 'b')
  const nextDay = put('2026-06-16', 'c')
  // Written to just now, but begun long before the session: it belongs to another one.
  put('2026-05-01', 'old')
  put('2025-12-31', 'older')
  if (process.platform !== 'win32') chmodSync(put('2026-06-15', 'a'), 0)
  if (process.platform !== 'win32') symlinkSync('/nowhere', join(home, 'sessions', '2026', '06', '15', 'rollout-z.jsonl'))
  const found = codexFiles(['/work/tree'], since).get('/work/tree')!
  if (process.getuid?.() !== 0) expect(found.sort()).toEqual([good, nextDay])
})
