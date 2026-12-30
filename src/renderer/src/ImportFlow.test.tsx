// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { ImportPreview } from '../../shared/types'
import { ImportFlow } from './Lessons'
import { stubApi } from './test/dom'

const preview = (damaged?: number): ImportPreview => ({ file: '/b/backup.md', damaged, exportedAt: '2026-12-20T10:00:00.000Z', teams: [{ id: 't', name: 'Acme', count: 2 }], tools: 0, skills: [] }) as unknown as ImportPreview

it('says how many damaged entries are left out, and how many lessons wait for somebody else', async () => {
  stubApi({
    teams: vi.fn(async () => ({ teams: [{ id: 't', name: 'Acme' }] })),
    reviewImport: vi.fn(async () => [{ from: 't', to: 't', toName: 'Acme', added: 2, unchanged: 0, conflicts: [] }]),
    applyImport: vi.fn(async () => ({ added: 2, replaced: 0, kept: 0, refused: 0, queued: 0, waiting: 2 }))
  })
  render(<ImportFlow preview={preview(3)} onDone={() => {}} />)
  expect((await screen.findByRole('status')).textContent).toBe('3 entries in this file are damaged and are left out. The rest can be imported.')
  await screen.findByRole('option', { name: 'Into Acme' })
  const next = screen.getAllByRole('button').at(-1)!
  await userEvent.click(next)
  await userEvent.click(await screen.findByRole('button', { name: 'Import' }))
  expect(await screen.findByText(/2 lessons added, 2 waiting for somebody else to approve them/)).toBeTruthy()
})

it('says nothing about damage in a whole file', async () => {
  stubApi({ teams: vi.fn(async () => ({ teams: [] })) })
  render(<ImportFlow preview={preview()} onDone={() => {}} />)
  await screen.findByText(/exported/)
  expect(screen.queryByRole('status')).toBeNull()
})
