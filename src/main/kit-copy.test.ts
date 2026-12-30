import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { refreshExistingKit, refreshKit } from './kit-copy'

it('renews the server files after an update, keeps the server’s .env, and copies nothing unasked', () => {
  const home = mkdtempSync(join(tmpdir(), 'adk-kit-'))
  const from = join(home, 'shipped')
  const kit = join(home, 'kit')
  mkdirSync(join(from, 'server'), { recursive: true })
  const ship = (text: string) => writeFileSync(join(from, 'server', 'package.json'), text)
  const got = () => readFileSync(join(kit, 'server', 'package.json'), 'utf8')
  ship('one')
  expect(refreshExistingKit(from, kit, '0.17.2')).toBe(false)
  expect(existsSync(kit)).toBe(false)
  refreshKit(from, kit, '0.17.2')
  writeFileSync(join(kit, 'server', '.env'), 'TEAM_TOKEN=x')
  ship('two')
  refreshKit(from, kit, '0.17.2')
  expect(got()).toBe('one')
  expect(refreshExistingKit(from, kit, '0.18.0')).toBe(true)
  expect(got()).toBe('two')
  expect(readFileSync(join(kit, 'server', '.env'), 'utf8')).toBe('TEAM_TOKEN=x')
})
