// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ExportActivity } from './TeamDialog'

vi.hoisted(() => void ((window as unknown as { api: object }).api = { platform: 'darwin' }))
afterEach(cleanup)

it('says where the file went, or why there is none', async () => {
  const exportActivity = vi.fn().mockResolvedValueOnce('/tmp/a.csv').mockRejectedValueOnce(new Error('Only a team admin can.'))
  window.api = { exportActivity } as unknown as typeof window.api
  render(<ExportActivity teamId="t1" />)
  fireEvent.click(screen.getByText('Export activity…'))
  expect((await screen.findByRole('status')).textContent).toBe('Saved to /tmp/a.csv')
  fireEvent.click(screen.getByText('Export activity…'))
  expect(await screen.findByText('Only a team admin can.')).toBeTruthy()
})
