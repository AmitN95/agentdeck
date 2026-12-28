// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PhonePing } from './SettingsDialog'

vi.hoisted(() => void ((window as unknown as { api: object }).api = { platform: 'darwin' }))

afterEach(cleanup)

it('saves an https address, sends a test, and refuses anything else', async () => {
  const set = vi.fn()
  const testPhonePing = vi.fn().mockResolvedValueOnce('').mockResolvedValueOnce('The address answered 403.')
  window.api = { testPhonePing } as unknown as typeof window.api
  render(<PhonePing url="" set={set} />)
  const input = screen.getByLabelText('Webhook address for your phone')
  const test = screen.getByText('Send a test') as HTMLButtonElement
  expect(test.disabled).toBe(true)
  fireEvent.change(input, { target: { value: 'http://x.test' } })
  fireEvent.blur(input)
  expect(screen.getByText('The address has to start with https://.')).toBeTruthy()
  expect(set).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: ' https://ntfy.sh/t ' } })
  fireEvent.blur(input)
  expect(set).toHaveBeenCalledWith({ phonePingUrl: 'https://ntfy.sh/t' })
  fireEvent.click(test)
  expect(await screen.findByText('Sent. Look at your phone.')).toBeTruthy()
  fireEvent.click(test)
  expect(await screen.findByText('The address answered 403.')).toBeTruthy()
})
