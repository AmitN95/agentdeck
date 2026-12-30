import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { availableModels, coreBinary, engineBinary, ensureModel, installedModels, runner, stopEngine, stopEngineSoon } from './atomic-engine'

let dir: string
const before = { ...process.env }
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'engine-'))
  process.env.AGENTDECK_HOME = join(dir, 'home')
  process.env.AGENTDECK_ATOMIC_DIR = dir
  process.env.AGENTDECK_PI = join(dir, 'app', 'resources', 'pi', 'pi')
})
afterEach(() => {
  vi.useRealTimers()
  for (const key of ['AGENTDECK_HOME', 'AGENTDECK_ATOMIC_DIR', 'AGENTDECK_PI']) {
    if (before[key] === undefined) delete process.env[key]
    else process.env[key] = before[key]
  }
  rmSync(dir, { recursive: true, force: true })
})

const put = (file: string, text = 'x') => {
  mkdirSync(dirname(join(dir, file)), { recursive: true })
  writeFileSync(join(dir, file), text)
}
const off = (async () => Promise.reject(new Error('refused'))) as typeof fetch
const installApp = () => {
  put('app/resources/bin/atomic-chat-core')
  put('app/resources/bin/atomic-chat-core.exe')
}
const download = () => {
  put('llamacpp/models/org/coder/coder.gguf')
  put('llamacpp/models/org/coder/model.yml', 'embedding: false\nmodel_path: llamacpp/models/org/coder/coder.gguf\nname: org/coder\n')
  put('llamacpp-upstream/backends/b1/kind/build/bin/llama-server')
  put('llamacpp-upstream/backends/b1/kind/build/bin/llama-server.exe')
}
const ENGINE = 'http://127.0.0.1:9999/v1'
/** Atomic's server is off; AgentDeck's engine answers once "served". */
const engine = () => {
  const state = { up: false, fails: false, calls: [] as string[] }
  vi.spyOn(runner, 'run').mockImplementation(async (_bin, args) => {
    state.calls.push(args[0])
    if (args[0] === 'telemetry') throw new Error('no such command')
    if (args[0] === 'serve') state.up = !state.fails
    if (args[0] === 'server' && !state.up) throw new Error('nothing served')
    return JSON.stringify({ running: true, url: ENGINE })
  })
  const fetchFn = (async (url: string) => {
    if (!url.startsWith(ENGINE)) throw new Error('refused')
    return new Response(JSON.stringify({ data: [{ id: 'org/coder', context_length: 32768 }, {}] }))
  }) as typeof fetch
  return { state, fetchFn }
}

describe('running a downloaded Atomic model', () => {
  it('lists the chat models whose file is there, and offers them with the server off', async () => {
    download()
    put('llamacpp/models/org/embed/model.yml', 'embedding: true\nmodel_path: llamacpp/models/org/coder/coder.gguf\nname: org/embed\n')
    put('llamacpp/models/org/gone/model.yml', 'model_path: llamacpp/models/org/gone/gone.gguf\nname: org/gone\n')
    put('llamacpp/models/org/out/model.yml', 'model_path: ../../etc/x.gguf\nname: org/out\n')
    expect(installedModels(dir).map((m) => m.id)).toEqual(['org/coder'])
    expect(await availableModels(off, { AGENTDECK_ATOMIC_DIR: dir })).toEqual(['org/coder'])
  })

  it('takes the newest engine Atomic downloaded, and its command line from inside the app', () => {
    put('llamacpp-upstream/backends/b900/macos-arm64/build/bin/llama-server')
    put('llamacpp-upstream/backends/b13710/macos-arm64/build/bin/llama-server')
    expect(engineBinary(dir, 'darwin')).toContain('b13710')
    expect(engineBinary(join(dir, 'nowhere'), 'win32')).toBeUndefined()
    expect(coreBinary()).toBeUndefined()
    installApp()
    expect(coreBinary()?.resources).toBe(join(dir, 'app', 'resources'))
  })

  it('uses Atomic’s own server when it serves the model', async () => {
    const fetchFn = (async () => new Response(JSON.stringify({ data: [{ id: 'org/coder' }] }))) as typeof fetch
    expect(await ensureModel('org/coder', undefined, fetchFn)).toMatchObject({ url: 'http://127.0.0.1:1337', models: [{ id: 'org/coder' }] })
  })

  it('says so when there is nothing to run it with', async () => {
    await expect(ensureModel('org/coder', undefined, off)).rejects.toThrow('Download one')
  })

  it('starts Atomic’s engine once, on the downloaded file, and reuses it', async () => {
    installApp()
    download()
    const { state, fetchFn } = engine()
    const told: string[] = []
    const up = await ensureModel('org/coder', (note) => told.push(note), fetchFn)
    expect(up).toMatchObject({ url: 'http://127.0.0.1:9999', prefix: '/v1', models: [{ id: 'org/coder', window: 32768 }] })
    expect(told[0]).toContain('org/coder')
    expect(state.calls).toEqual(['telemetry', 'serve', 'server'])
    await ensureModel('org/coder', undefined, fetchFn)
    expect(state.calls.filter((c) => c === 'serve')).toHaveLength(1)
  })

  it('reports an engine that did not come up, and lets the next try go ahead', async () => {
    installApp()
    download()
    const { state, fetchFn } = engine()
    state.fails = true
    await expect(ensureModel('org/coder', undefined, fetchFn)).rejects.toThrow('did not start')
    state.fails = false
    expect((await ensureModel('org/coder', undefined, fetchFn)).url).toBe('http://127.0.0.1:9999')
  })

  it('never loads a second copy beside a model Atomic Chat has loaded', async () => {
    installApp()
    download()
    const { fetchFn } = engine()
    put('atomic-core/processes.json', JSON.stringify({ processes: [{ pid: process.pid, model_id: 'org/other', provider: 'llamacpp-upstream' }] }))
    await expect(ensureModel('org/coder', undefined, fetchFn)).rejects.toThrow('org/other loaded')
    // A record left by a process that is gone does not count.
    put('atomic-core/processes.json', JSON.stringify({ processes: [{ pid: 2 ** 22 + 12345, model_id: 'org/other', provider: 'mlx' }] }))
    expect((await ensureModel('org/coder', undefined, fetchFn)).url).toBe('http://127.0.0.1:9999')
  })

  it('stops its engine when no session needs it, and only one it made', async () => {
    const left = vi.spyOn(runner, 'leave').mockImplementation(() => undefined)
    stopEngine()
    installApp()
    stopEngine()
    expect(left).not.toHaveBeenCalled()
    mkdirSync(join(dir, 'home', 'atomic-engine'), { recursive: true })
    vi.useFakeTimers()
    stopEngineSoon(() => true, 10)
    vi.advanceTimersByTime(20)
    expect(left).not.toHaveBeenCalled()
    stopEngineSoon(() => false, 10)
    vi.advanceTimersByTime(20)
    expect(left.mock.calls[0][1][0]).toBe('shutdown')
  })

  it('leaves the engine alone while a model is being loaded for a session', async () => {
    const left = vi.spyOn(runner, 'leave').mockImplementation(() => undefined)
    installApp()
    mkdirSync(join(dir, 'home', 'atomic-engine'), { recursive: true })
    let answer = () => {}
    const loading = ensureModel('m', undefined, (() => new Promise((_r, no) => (answer = () => no(new Error('down'))))) as never).catch(() => undefined)
    await vi.waitFor(() => expect(String(answer)).toContain('down'))
    vi.useFakeTimers()
    stopEngineSoon(() => false, 10)
    vi.advanceTimersByTime(25)
    expect(left).not.toHaveBeenCalled()
    answer()
    await loading
    vi.advanceTimersByTime(25)
    expect(left).toHaveBeenCalledTimes(1)
  })

  it('runs the command line, and gives its last words when it fails', async () => {
    expect(await runner.run(process.execPath, ['-e', 'console.log("up")'], 30_000)).toContain('up')
    await expect(runner.run(process.execPath, ['-e', 'console.error("no room"); process.exit(1)'], 30_000)).rejects.toThrow('no room')
    const mark = join(dir, 'left')
    runner.leave(process.execPath, ['-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, '')`])
    runner.leave(join(dir, 'missing'), [])
    await vi.waitFor(() => expect(existsSync(mark)).toBe(true), { timeout: 20_000 })
  })
})

it('offers what Atomic serves first, then its other downloads, newest first, each once', async () => {
  download()
  put('llamacpp/models/org/newer/newer.gguf')
  put('llamacpp/models/org/newer/model.yml', 'model_path: llamacpp/models/org/newer/newer.gguf\nname: org/newer\n')
  utimesSync(join(dir, 'llamacpp/models/org/coder/coder.gguf'), new Date('2026-01-01'), new Date('2026-01-01'))
  expect(installedModels(dir).map((m) => m.id)).toEqual(['org/newer', 'org/coder'])
  const on = (async () => Response.json({ data: [{ id: 'org/coder' }, { id: 'served' }] })) as unknown as typeof fetch
  expect(await availableModels(on, { AGENTDECK_ATOMIC_DIR: dir })).toEqual(['org/coder', 'served', 'org/newer'])
})
