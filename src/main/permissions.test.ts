import { expect, it } from 'vitest'
import { mayUse, windowPatch } from './permissions'

it('gives the window the clipboard to write to, and nothing else', () => {
  expect(mayUse('clipboard-sanitized-write')).toBe(true)
  for (const p of ['media', 'geolocation', 'notifications', 'clipboard-read', 'openExternal', 'fileSystem']) expect(mayUse(p), p).toBe(false)
})

it('lets the window turn a folder off, never name one', () => {
  expect(windowPatch({ knowledgeDir: '/etc', backupDir: '/etc', theme: 'dark' })).toEqual({ theme: 'dark' })
  expect(windowPatch({ knowledgeDir: '', backupDir: '' })).toEqual({ knowledgeDir: '', backupDir: '' })
  expect(windowPatch(null as unknown as object)).toEqual({})
})
