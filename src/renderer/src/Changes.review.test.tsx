// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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

/** The same file after the agent put `above` over the flag line, and what the flag line now says. */
const later = (above: string, flag = '++flag') => ({ ...diff, patch: `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -3,3 +3,4 @@\n same\n${above}---flag\n+${flag}\n` })
const written = async (id: string, api: Record<string, unknown>) => {
  const s = { id, agent: 'claude', status: 'waiting', baseBranch: 'main' } as never
  stubApi({ diff: vi.fn(() => Promise.resolve(diff)) })
  const v = render(<Changes session={s} onError={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Comment on line 4 of a.ts' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment on line 4 of a.ts' }), { target: { value: 'why?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
  v.unmount()
  const calls = stubApi(api)
  render(<Changes session={s} onError={vi.fn()} />)
  await screen.findByText('1 comment not sent')
  return { calls }
}

it('a saved comment follows its line, and is sent with the line it is on now', async () => {
  const { calls: api } = await written('moved', { diff: vi.fn(() => Promise.resolve(later('+new\n'))), sendReview: vi.fn(() => Promise.resolve()) })
  expect(await screen.findByText('why?')).toBeTruthy()
  // Editing it there does not make a second one.
  fireEvent.click(screen.getByRole('button', { name: 'Comment on line 5 of a.ts' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment on line 5 of a.ts' }), { target: { value: 'why so?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
  expect(screen.getByText('1 comment not sent')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Send to agent' }))
  await vi.waitFor(() => expect(api.sendReview).toHaveBeenCalledWith('moved', [{ path: 'a.ts', line: 5, side: 'new', code: '++flag', text: 'why so?' }]))
})

it('a saved comment that moved is sent with its new line, without an edit', async () => {
  const { calls: api } = await written('moved2', { diff: vi.fn(() => Promise.resolve(later('+new\n'))), sendReview: vi.fn(() => Promise.resolve()) })
  await screen.findByText('why?')
  fireEvent.click(screen.getByRole('button', { name: 'Send to agent' }))
  await vi.waitFor(() => expect(api.sendReview).toHaveBeenCalledWith('moved2', [expect.objectContaining({ line: 5, text: 'why?' })]))
  await vi.waitFor(() => expect(screen.queryByText('1 comment not sent')).toBeNull())
})

it('a saved comment whose line is gone stays in view, to edit or remove', async () => {
  await written('gone', { diff: vi.fn(() => Promise.resolve(later('', 'other'))) })
  expect(await screen.findByText(/The line you commented on in/)).toBeTruthy()
  expect(screen.getByText('why?')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  // Emptying the box does not take it away.
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment on a changed line of a.ts' }), { target: { value: '' } })
  fireEvent.change(screen.getByPlaceholderText('Commit message'), { target: { value: 'x' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment on a changed line of a.ts' }), { target: { value: 'still?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
  expect(screen.getByText('still?')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
  expect(screen.queryByText('1 comment not sent')).toBeNull()
})

it('Escape asks before it drops a comment you typed, and the box goes on where the text ends', async () => {
  stubApi({ diff: vi.fn(() => Promise.resolve(diff)) })
  const s = { id: 'esc', agent: 'claude', status: 'waiting', baseBranch: 'main' } as never
  const v = render(<Changes session={s} onError={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Comment on line 4 of a.ts' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment on line 4 of a.ts' }), { target: { value: 'half a tho' } })
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment on line 4 of a.ts' }), { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  v.unmount()
  render(<Changes session={s} onError={vi.fn()} />)
  const box = (await screen.findByRole('textbox', { name: 'Comment on line 4 of a.ts' })) as HTMLTextAreaElement
  // The caret is set after the box is drawn.
  await waitFor(() => expect([box.value, box.selectionStart]).toEqual(['half a tho', 10]))
  fireEvent.keyDown(box, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
  expect(screen.queryByRole('textbox', { name: 'Comment on line 4 of a.ts' })).toBeNull()
})
