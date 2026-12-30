import { describe, expect, it, vi } from 'vitest'
import { Starts } from './starts'

const tick = (ms = 5) => new Promise<void>((r) => setTimeout(r, ms))

describe('starting a session', () => {
  it('happens once for two clicks', async () => {
    const starts = new Starts()
    const start = vi.fn(() => tick())
    await Promise.all([starts.run('a', start), starts.run('a', start), starts.run('b', start)])
    expect(start).toHaveBeenCalledTimes(2)
    await starts.run('a', start)
    expect(start).toHaveBeenCalledTimes(3)
    expect(starts.has('a')).toBe(false)
  })

  it('does not go on after a stop, and a new start does not join the stopped one', async () => {
    const starts = new Starts()
    const opened: string[] = []
    const begin = (name: string) => starts.run('a', async (current) => {
      await tick()
      if (current()) opened.push(name)
    })
    const first = begin('first')
    await starts.stop('a', 1000)
    await first
    await begin('second')
    expect(opened).toEqual(['second'])
  })

  it('waits only so long for one that hangs, and does not mind one that fails', async () => {
    const starts = new Starts()
    void starts.run('a', () => new Promise(() => {}))
    await starts.stop('a', 5)
    await starts.stop('a')
    const failing = starts.run('b', () => Promise.reject(new Error('no'))).catch((e: Error) => e.message)
    await starts.settled('b')
    expect(await failing).toBe('no')
    await starts.settled('b')
  })
})

it('stopping a start that fails does not fail the stop', async () => {
  const starts = new Starts()
  const failing = starts.run('a', async () => {
    await tick()
    throw new Error('no model')
  })
  const seen = failing.catch((e: Error) => e.message)
  await expect(starts.stop('a', 1000)).resolves.toBeUndefined()
  expect(await seen).toBe('no model')
  expect(starts.has('a')).toBe(false)
})
