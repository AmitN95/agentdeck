import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { AgentHub } from './agent-hub'
import { BackupScheduler } from './backup'
import { InitialContext } from './initialcontext'
import { Inbox } from './inbox'
import { damaged, readSaved, writeWhole } from './safe-write'
import { Supervisor } from './supervisor'
import { editHooks } from './team/hooks'
import { Teams } from './team/registry'

const dir = () => mkdtempSync(join(tmpdir(), 'adk-saved-'))

it('treats valid JSON of another kind as damaged, and uses the last good copy', () => {
  const file = join(dir(), 'list.json')
  writeWhole(file, '["a"]')
  writeWhole(file, '["a","b"]')
  writeFileSync(file, 'null')
  damaged.length = 0
  expect(readSaved<string[]>(file, [])).toEqual(['a'])
  expect(damaged).toMatchObject([{ file, restored: true }])
  writeFileSync(file, '{}')
  writeFileSync(`${file}.bak`, '{}')
  expect(readSaved<string[]>(file, [])).toEqual([])
  expect(readSaved(join(dir(), 'none.json'), { a: 1 })).toEqual({ a: 1 })
  damaged.length = 0
})

// A folder in its place stands for any file that is there and cannot be read (no permission, too many open files).
it('does not write over a file it could not read', () => {
  const file = join(dir(), 'state.json')
  mkdirSync(file)
  damaged.length = 0
  expect(readSaved(file, {})).toEqual({})
  writeWhole(file, '{"new":1}')
  expect(readFileSync(file, 'utf8')).toBe('{"new":1}')
  expect(damaged).toMatchObject([{ file, restored: false }])
  expect(existsSync(damaged[0].kept)).toBe(true)
  damaged.length = 0
})

it('keeps a damaged list of notices, supervisor reviews and initial context aside', () => {
  const d = dir()
  const kept = (name: string) => readdirSync(d).some((f) => f.startsWith(`${name}.unreadable-`))
  for (const name of ['inbox.json', 'sup.json', 't1.json']) writeFileSync(join(d, name), '[{"text":"the only copy"')
  const inbox = new Inbox(join(d, 'inbox.json'))
  expect(inbox.list()).toEqual([])
  expect(new Supervisor(join(d, 'sup.json'), {} as never).report('k')).toBeUndefined()
  expect(new InitialContext(d).entries('t1')).toEqual([])
  for (const name of ['inbox.json', 'sup.json', 't1.json']) expect(kept(name), name).toBe(true)
  damaged.length = 0
})

it('starts with files that hold "null" or a list where an object belongs', () => {
  for (const text of ['null', '[]', '{}']) {
    const d = dir()
    for (const f of ['config.json', 'teams.json', 'agents.json', 'agent-runs.json', 'backup.json']) writeFileSync(join(d, f), text)
    const teams = new Teams(d)
    expect(teams.all().length, text).toBeGreaterThan(0)
    expect(new AgentHub(join(d, 'agents.json'), join(d, 'agent-runs.json'), {} as never).list(), text).toBeTruthy()
    expect(new BackupScheduler(teams, join(d, 'backup.json'), d).due({ backupSchedule: 'off' } as never), text).toBe(false)
  }
  damaged.length = 0
})

it('leaves your own copy of an agent’s settings alone', () => {
  const file = join(dir(), 'settings.json')
  writeFileSync(file, '{"theme":"dark"}')
  writeFileSync(`${file}.bak`, 'my own copy')
  expect(editHooks(file, { Stop: [{ hooks: [{ type: 'command', command: 'x agentdeck' }] }] } as never)).toBe(true)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ theme: 'dark', hooks: { Stop: expect.anything() } })
  expect(readFileSync(`${file}.bak`, 'utf8')).toBe('my own copy')
  rmSync(file)
})
