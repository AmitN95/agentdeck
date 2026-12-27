// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubApi } from './test/dom'
import { BrowserChats } from './BrowserChats'

afterEach(cleanup)
const show = (url = 'https://team.example.com/mcp') => render(<BrowserChats url={url} token="agent_abc" />)

describe('connecting Claude in the browser', () => {
  it('gives the variables for the web and the address for a chat', () => {
    stubApi({})
    const { container } = show()
    const copies = [...container.querySelectorAll('.copy code')].map((c) => c.textContent)
    expect(copies).toEqual(['AGENTDECK_URL=https://team.example.com\nAGENTDECK_TOKEN=agent_abc', 'https://team.example.com/mcp', 'agent_abc'])
    expect(container.querySelector('.error')).toBeNull()
  })

  it('says when a browser could not reach the server', () => {
    stubApi({})
    for (const [url, said] of [
      ['http://localhost:8787/mcp', 'your own network'],
      ['http://team.example.com/mcp', 'not HTTPS'],
      ['https://team.example.com:8787/mcp', 'port 443']
    ]) {
      show(url)
      expect(screen.getByText(new RegExp(said))).toBeTruthy()
      cleanup()
    }
  })

  it('adds the files to a project and warns about ignored ones', async () => {
    const webAgentSetup = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ folder: 'shop', files: ['.mcp.json'], ignored: ['.mcp.json'] })
    stubApi({ webAgentSetup })
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Add to a project…' }))
    await waitFor(() => expect(webAgentSetup).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add to a project…' }))
    expect((await screen.findByRole('status')).textContent).toBe('Added .mcp.json to shop.')
    expect(screen.getByText(/Git ignores .mcp.json/)).toBeTruthy()
  })

  it('shows why the files could not be added', async () => {
    stubApi({ webAgentSetup: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'team:webAgentSetup': Error: .mcp.json is not valid JSON.")) })
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Add to a project…' }))
    expect((await screen.findByRole('alert')).textContent).toContain('.mcp.json is not valid JSON.')
  })
})
