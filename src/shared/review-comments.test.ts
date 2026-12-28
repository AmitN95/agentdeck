import { expect, it } from 'vitest'
import { cleanComments, reviewFile, reviewNote } from './review-comments'
import { nextForYou } from './next'

it('drops unusable comments and control characters, and keeps your line breaks', () => {
  const [c, ...rest] = cleanComments([
    { path: 'a.ts', line: 3, side: 'new', code: 'x\u001b[201~\nrm', text: 'first\r\nsecond\u001b' },
    { path: 'a.ts', line: 3, text: '   ' },
    { path: '', line: 1, text: 'no file' },
    { path: 'a.ts', text: 'no line' },
    null
  ])
  expect(rest).toHaveLength(0)
  expect(c.text).toBe('first\nsecond')
  expect(c.code).not.toMatch(/[\u001b\n]/)
  expect(cleanComments('nope')).toEqual([])
})

it('writes each comment with its file, line and quoted code', () => {
  const file = reviewFile(cleanComments([{ path: 'a.ts', line: 3, side: 'old', code: '# not a heading', text: 'keep this' }]))
  expect(file).toContain('## 1. a.ts, line 3 (removed line)')
  expect(file).toContain('\n    # not a heading\n')
  expect(reviewNote(1)).toContain('a review comment')
  expect(reviewNote(2)).toContain('2 review comments')
})

it('goes to who has waited longest, cycles, and falls back to finished sessions', () => {
  const s = (id: string, attention: 'done' | 'input', statusSince: number) => ({ id, status: 'waiting' as const, attention, statusSince })
  const list = [s('done', 'done', 1), s('late', 'input', 30), s('early', 'input', 10)]
  expect(nextForYou(list, null)).toBe('early')
  expect(nextForYou(list, 'early')).toBe('late')
  expect(nextForYou(list, 'late')).toBe('early')
  expect(nextForYou([s('done', 'done', 1), s('b', 'done', 2)], 'done')).toBe('b')
  expect(nextForYou([s('only', 'input', 1)], 'only')).toBeNull()
  expect(nextForYou([], null)).toBeNull()
})
