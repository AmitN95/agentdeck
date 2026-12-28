// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CompanySignIn } from './TeamDialog'

vi.hoisted(() => void ((window as unknown as { api: object }).api = { platform: 'darwin' }))
afterEach(cleanup)

it('signs in to the given server, and says what went wrong', async () => {
  const signInTeam = vi.fn().mockRejectedValueOnce(new Error('This team server has no single sign-on.')).mockResolvedValueOnce({})
  window.api = { signInTeam } as unknown as typeof window.api
  const onJoined = vi.fn()
  render(<CompanySignIn onJoined={onJoined} />)
  fireEvent.change(screen.getByLabelText('Team server address'), { target: { value: 'https://team.test' } })
  fireEvent.click(screen.getByText('Sign in'))
  expect(await screen.findByText(/no single sign-on/)).toBeTruthy()
  fireEvent.click(screen.getByText('Sign in'))
  await vi.waitFor(() => expect(onJoined).toHaveBeenCalled())
  expect(signInTeam).toHaveBeenLastCalledWith('https://team.test')
})
