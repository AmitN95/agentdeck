// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Changes, patchLines } from './Changes'
import { stubApi } from './test/dom'

const patch = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -3,3 +3,3 @@\n same\n---flag\n+++flag\n\\ No newline at end of file\n'
const diff = { stat: '', patch, files: [{ path: 'a.ts', status: 'M', uncommitted: true }] }
const session = { id: 'c1', agent: 'claude', status: 'waiting', baseBranch: 'main' } as never

it('numbers hunk lines, including content that looks like a file header', () => {
  expect(patchLines(patch).map((l) => l.at && `${l.at.side}${l.at.line}`).filter(Boolean)).toEqual(['new3', 'old4', 'new4'])
})

it('keeps a comment until it is sent, then sends its file, line and code', async () => {
  const api = stubApi({ diff: vi.fn(() => Promise.resolve(diff)), sendReview: vi.fn(() => Promise.resolve()) })
  const view = render(<Changes session={session} onError={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Comment on line 4 of a.ts' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment on line 4 of a.ts' }), { target: { value: 'why?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
  view.unmount()
  render(<Changes session={session} onError={vi.fn()} />)
  expect(await screen.findByText('1 comment not sent')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Send to agent' }))
  await vi.waitFor(() => expect(screen.queryByText('1 comment not sent')).toBeNull())
  expect(api.sendReview).toHaveBeenCalledWith('c1', [{ path: 'a.ts', line: 4, side: 'new', code: '++flag', text: 'why?' }])
})

it('asks before discarding, then offers to undo', async () => {
  const api = stubApi({ diff: vi.fn(() => Promise.resolve(diff)), discard: vi.fn(() => Promise.resolve()), undoDiscard: vi.fn(() => Promise.resolve()) })
  render(<Changes session={session} onError={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Discard the changes to a.ts' }))
  expect(api.discard).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
  await vi.waitFor(() => expect(api.discard).toHaveBeenCalledWith('c1', 'a.ts'))
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await vi.waitFor(() => expect(api.undoDiscard).toHaveBeenCalledWith('c1'))
})
