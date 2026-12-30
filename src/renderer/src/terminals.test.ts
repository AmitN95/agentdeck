// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'

let typed: (d: string) => void
let written: () => void
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }))
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options = {}
    loadAddon() {}
    open() {}
    dispose() {}
    onData(cb: (d: string) => void) {
      typed = cb
    }
    onResize() {}
    write(_: string, done?: () => void) {
      if (done) written = done
    }
  }
}))
const write = vi.fn()
let data: (id: string, d: string) => void
const load = async (backlog: () => Promise<string>) => {
  ;(window as unknown as { api: object }).api = { onData: (cb: typeof data) => (data = cb), write, resize() {}, backlog }
  vi.resetModules()
  return import('./terminals')
}
beforeEach(() => void write.mockClear())
const settled = () => new Promise((r) => setTimeout(r))

it('answers xterm gives to old output are not typed into the session', async () => {
  const { getTerminal } = await load(async () => 'old')
  getTerminal('a')
  await settled()
  typed('answer')
  expect(write).not.toHaveBeenCalled()
  written()
  typed('mine')
  expect(write).toHaveBeenCalledWith('a', 'mine')
})

it('a program that has just started still gets its answer', async () => {
  const { getTerminal } = await load(async () => 'new')
  data('a', 'new')
  getTerminal('a')
  await settled()
  typed('answer')
  expect(write).toHaveBeenCalledWith('a', 'answer')
})

it('shows live output when the old output cannot be read', async () => {
  const { getTerminal } = await load(() => Promise.reject(new Error('gone')))
  const e = getTerminal('a')
  await settled()
  expect(e.ready).toBe(true)
})
