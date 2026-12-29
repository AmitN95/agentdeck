import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { piDir } from './pi'
import { removeSessionFiles } from './session-files'

it('removes the files holding keys and tokens, and keeps the conversations and other sessions', () => {
  const home = mkdtempSync(join(tmpdir(), 'agentdeck-files-'))
  vi.stubEnv('AGENTDECK_HOME', home)
  const pi = piDir('/w/one')
  const gone = [join(pi, 'models.json'), join(pi, 'mcp.json'), join(home, 'mcp', 'sessions', 'ab-1.json'), join(home, 'mcp', 'lessons', 'ab-1.json'), join(home, 'mcp', 'lessons', 'ab-1', 'hooks.json')]
  const kept = [join(pi, 'sessions', 'talk.jsonl'), join(home, 'mcp', 'lessons', 'cd-2.json'), join(home, 'mcp', 'pi-lessons.js')]
  for (const f of [...gone, ...kept]) (mkdirSync(dirname(f), { recursive: true }), writeFileSync(f, 'x'))
  removeSessionFiles(home, 'ab-1', '/w/one')
  expect(gone.filter(existsSync)).toEqual([])
  expect(kept.filter(existsSync)).toEqual(kept)
  removeSessionFiles(home, '', '/w/one')
  expect(kept.filter(existsSync)).toEqual(kept)
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})
