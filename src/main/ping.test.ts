import { expect, it, vi } from 'vitest'
import { pingText, sendPing } from './ping'

const s = (status: 'running' | 'waiting' | 'exited', more: object = {}) => ({ repoKey: 'github.com/acme/shop', status, title: 'secret title', ...more })

it('names the project and what happened, never the title', () => {
  expect(pingText(s('waiting'))).toBe('AgentDeck: a session in shop needs you.')
  expect(pingText(s('waiting', { attention: 'done' }))).toBe('AgentDeck: a session in shop finished.')
  expect(pingText(s('exited', { exitCode: 1 }))).toBe('AgentDeck: a session in shop stopped.')
  expect(pingText(s('running'))).toBeNull()
})

it('posts plain text, or what Slack wants, and only over https', async () => {
  const post = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('', { status: 200 }))
  expect(await sendPing('https://ntfy.sh/topic', 'hi', post as typeof fetch)).toBe('')
  expect(post.mock.calls[0][1]?.body).toBe('hi')
  await sendPing('https://hooks.slack.com/services/x', 'hi', post as typeof fetch)
  expect(post.mock.calls[1][1]?.body).toBe('{"text":"hi"}')
  expect(await sendPing('http://ntfy.sh/topic', 'hi', post as typeof fetch)).toMatch('https')
  expect(post).toHaveBeenCalledTimes(2)
  expect(await sendPing('https://x.test', 'hi', (async () => new Response('', { status: 403 })) as typeof fetch)).toMatch('403')
  expect(await sendPing('https://x.test', 'hi', (async () => Promise.reject(new Error('down'))) as typeof fetch)).toMatch('reached')
})
