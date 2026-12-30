import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it } from 'vitest'
import { commitAll, discardChange, restoreChange } from './git'

let repo = ''
const g = (...args: string[]) => execFileSync('git', args, { cwd: repo }).toString()
const file = (name: string) => join(repo, name)

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'ad-discard-'))
  g('init', '-q')
  g('config', 'user.email', 'a@b.c')
  g('config', 'user.name', 'a')
  g('config', 'core.autocrlf', 'false')
  writeFileSync(file('a.txt'), 'one\n')
  writeFileSync(file('gone.txt'), 'keep\n')
  g('add', '-A')
  g('commit', '-qm', 'init')
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('does not delete a new file it could not keep a copy of', async () => {
  writeFileSync(file('secret.txt'), 'mine')
  chmodSync(file('secret.txt'), 0)
  await expect(discardChange(repo, 'secret.txt')).rejects.toThrow()
  expect(existsSync(file('secret.txt'))).toBe(true)
})

it('commits only the deleted file you chose', async () => {
  rmSync(file('gone.txt'))
  writeFileSync(file('a.txt'), 'not yet\n')
  writeFileSync(file('new.txt'), 'not yet\n')
  await commitAll(repo, 'remove', ['gone.txt'])
  expect(g('show', '--name-status', '--format=').trim()).toBe('D\tgone.txt')
  expect(g('status', '--porcelain')).toBe(' M a.txt\n?? new.txt\n')
})

it('discards a modified file and puts it back byte for byte', async () => {
  const bytes = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a])
  writeFileSync(file('a.txt'), bytes)
  const patch = await discardChange(repo, 'a.txt')
  expect(readFileSync(file('a.txt'), 'utf8')).toBe('one\n')
  await restoreChange(repo, patch)
  expect(readFileSync(file('a.txt'))).toEqual(bytes)
})

it('removes a new file, staged or not, and brings it back', async () => {
  for (const staged of [false, true]) {
    writeFileSync(file('new [1].txt'), 'fresh\n')
    if (staged) g('add', '-A')
    const patch = await discardChange(repo, 'new [1].txt')
    expect(existsSync(file('new [1].txt'))).toBe(false)
    await restoreChange(repo, patch)
    expect(readFileSync(file('new [1].txt'), 'utf8')).toBe('fresh\n')
    g('reset', '-q')
  }
})

it('brings back an empty new file', async () => {
  writeFileSync(file('empty'), '')
  const patch = await discardChange(repo, 'empty')
  expect(existsSync(file('empty'))).toBe(false)
  await restoreChange(repo, patch)
  expect(readFileSync(file('empty'), 'utf8')).toBe('')
})

it('brings back a deleted file and a renamed one', async () => {
  g('rm', '-q', 'gone.txt')
  await discardChange(repo, 'gone.txt')
  expect(existsSync(file('gone.txt'))).toBe(true)
  g('mv', 'a.txt', 'b.txt')
  const patch = await discardChange(repo, 'b.txt')
  expect([existsSync(file('a.txt')), existsSync(file('b.txt'))]).toEqual([true, false])
  await restoreChange(repo, patch)
  expect([existsSync(file('a.txt')), existsSync(file('b.txt'))]).toEqual([false, true])
})

it('refuses a path git does not list as changed', async () => {
  await expect(discardChange(repo, 'a.txt')).rejects.toThrow('no uncommitted change')
  await expect(discardChange(repo, '../outside')).rejects.toThrow('no uncommitted change')
})
