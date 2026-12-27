import { describe, expect, it, vi } from 'vitest'
import { acceptingOllama } from './backend'

describe('an Ollama session on an older team server', () => {
  it('is the same for an Atomic Chat session', async () => {
    const send = async (r: { agent: string }[]) => {
      if (r.some((x) => x.agent === 'atomic')) throw new Error('team answered 400: invalid agent')
      return r.map((x) => x.agent)
    }
    await expect(acceptingOllama([{ agent: 'atomic' }], send)).resolves.toEqual(['claude'])
  })

  const rows = [{ agent: 'codex' }, { agent: 'ollama' }]

  it('is sent as Claude Code, which it runs, only after the server refuses it', async () => {
    const send = vi.fn(async (r: typeof rows) => {
      if (r.some((x) => x.agent === 'ollama')) throw new Error('team answered 400: invalid agent')
      return r.map((x) => x.agent)
    })
    await expect(acceptingOllama(rows, send)).resolves.toEqual(['codex', 'claude'])
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('is sent as itself to a server that knows it, and other refusals stand', async () => {
    await expect(acceptingOllama(rows, async (r) => r)).resolves.toBe(rows)
    await expect(acceptingOllama(rows, async () => Promise.reject(new Error('the token was rejected')))).rejects.toThrow('token')
    await expect(acceptingOllama([{ agent: 'codex' }], async () => Promise.reject(new Error('invalid agent')))).rejects.toThrow('invalid agent')
  })
})
