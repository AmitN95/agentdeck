// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubApi } from './test/dom'
import { ConnectAgent } from './ConnectAgent'

afterEach(cleanup)

async function show(url = 'https://team.example.com/mcp', api: Parameters<typeof stubApi>[0] = {}) {
  stubApi({ mcpEndpoint: vi.fn().mockResolvedValue({ url, token: 'mine' }), agentToken: vi.fn().mockResolvedValue('agent_abc'), ...api })
  const view = render(<ConnectAgent teamId="t" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Show how to connect' }))
  await screen.findByRole('button', { name: 'Terminal or CI' })
  return view
}
const pressed = () => screen.getByRole('button', { pressed: true }).textContent
const visible = (c: HTMLElement) => [...c.querySelectorAll('.copy code')].filter((e) => !e.closest('[hidden]')).map((e) => e.textContent)
const tab = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

describe('connecting an agent outside AgentDeck', () => {
  it('shows one place at a time, with what each needs', async () => {
    const { container } = await show()
    expect(pressed()).toBe('Claude Code on the web')
    expect(visible(container)).toEqual(['AGENTDECK_URL=https://team.example.com\nAGENTDECK_TOKEN=agent_abc', 'team.example.com'])
    tab('claude.ai chat')
    expect(visible(container).slice(0, 2)).toEqual(['https://team.example.com/mcp', 'agent_abc'])
    tab('Terminal or CI')
    expect(visible(container)[0]).toContain('claude mcp add')
    expect(container.querySelector('.error')).toBeNull()
  })

  it('starts on the terminal when a browser could not reach the server, and says why in the other places', async () => {
    for (const [url, said] of [
      ['http://localhost:8787/mcp', /your own network/],
      ['http://team.example.com/mcp', /not HTTPS/]
    ] as const) {
      await show(url)
      expect(pressed()).toBe('Terminal or CI')
      expect(screen.getAllByText(said)).toHaveLength(2)
      cleanup()
    }
    // Only claude.ai insists on port 443.
    await show('https://team.example.com:8787/mcp')
    expect(screen.getAllByText(/port 443/)).toHaveLength(1)
  })

  it('adds the files to a project, says what to do next and warns about ignored ones', async () => {
    const webAgentSetup = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ folder: 'shop', files: ['.mcp.json'], ignored: ['.mcp.json'] })
    await show(undefined, { webAgentSetup })
    fireEvent.click(screen.getByRole('button', { name: 'Choose a project…' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose a project…' })).toHaveProperty('disabled', false))
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Choose a project…' }))
    expect((await screen.findByRole('status')).textContent).toContain('Added to shop. Now commit and push: .mcp.json')
    expect(screen.getByText(/Git ignores .mcp.json/)).toBeTruthy()
    // Looking elsewhere and back keeps what was said.
    tab('Terminal or CI')
    tab('Claude Code on the web')
    expect(screen.getByRole('button', { name: 'Add to another project…' })).toBeTruthy()
  })

  it('shows why the files could not be added', async () => {
    const failed = new Error("Error invoking remote method 'team:webAgentSetup': Error: .mcp.json is not valid JSON.")
    await show(undefined, { webAgentSetup: vi.fn().mockRejectedValue(failed) })
    fireEvent.click(screen.getByRole('button', { name: 'Choose a project…' }))
    expect((await screen.findByRole('alert')).textContent).toBe('.mcp.json is not valid JSON.')
  })
})
