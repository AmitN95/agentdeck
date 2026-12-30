import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { MODEL_NAME } from '../shared/types'
import { atomicDataDir, atomicDown, atomicListing, atomicServer } from './atomic'
import { piBinaries } from './pi'

/**
 * Running an Atomic Chat model without anything to set up. Atomic's Local API Server is used when it is already on;
 * otherwise Atomic's own engine (the atomic-chat-core inside the app) is started on the model you downloaded, in a
 * folder of AgentDeck's. Atomic's data is only read: its settings and its own server stay as they are.
 */

export interface Endpoint {
  url: string
  prefix: string
  key: string
  models: { id: string; window?: number }[]
}

export const ENGINE_WINDOW = 32_768

const ownDir = () => join(process.env.AGENTDECK_HOME ?? join(homedir(), '.agentdeck'), 'atomic-engine')

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

export interface LocalModel {
  id: string
  file: string
}

/** The chat models Atomic Chat downloaded that its llama.cpp engine can serve, newest first. */
export function installedModels(data = atomicDataDir()): LocalModel[] {
  const found = new Map<string, LocalModel & { at: number }>()
  const walk = (dir: string, depth: number) => {
    for (const name of list(dir)) {
      const at = join(dir, name)
      if (name !== 'model.yml') {
        if (depth < 3) walk(at, depth + 1)
        continue
      }
      let yml = ''
      try {
        yml = readFileSync(at, 'utf8')
      } catch {
        continue
      }
      const field = (key: string) => new RegExp(`^${key}:\\s*['"]?(.+?)['"]?\\s*$`, 'm').exec(yml)?.[1]
      const id = field('name')
      const path = field('model_path')
      if (!id || !path || !MODEL_NAME.test(id) || field('embedding') === 'true' || field('decision') === 'true') continue
      const file = resolve(data, path)
      // A file inside Atomic's folder, or one you imported from elsewhere by its full path.
      if (!file.endsWith('.gguf') || (!file.startsWith(resolve(data) + sep) && file !== path) || !existsSync(file)) continue
      found.set(id, { id, file, at: statSync(at).mtimeMs })
    }
  }
  for (const provider of ['llamacpp', 'llamacpp-upstream']) walk(join(data, provider, 'models'), 0)
  return [...found.values()].sort((a, b) => b.at - a.at).map(({ id, file }) => ({ id, file }))
}

/** The newest llama-server Atomic Chat downloaded for this computer. */
export function engineBinary(data = atomicDataDir(), platform: NodeJS.Platform = process.platform): string | undefined {
  const exe = platform === 'win32' ? 'llama-server.exe' : 'llama-server'
  for (const provider of ['llamacpp-upstream', 'llamacpp']) {
    const root = join(data, provider, 'backends')
    const versions = list(root).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    for (const v of versions) {
      const found = list(join(root, v)).map((kind) => join(root, v, kind, 'build', 'bin', exe)).find(existsSync)
      if (found) return found
    }
  }
  return undefined
}

/** The atomic-chat-core command line inside the app, beside its agent. */
export function coreBinary(): { bin: string; resources: string } | undefined {
  for (const pi of piBinaries()) {
    const resources = dirname(dirname(pi))
    const bin = join(resources, 'bin', process.platform === 'win32' ? 'atomic-chat-core.exe' : 'atomic-chat-core')
    if (existsSync(bin)) return { bin, resources }
  }
  return undefined
}

/** The models to offer: what a running Atomic server serves, and what is downloaded. */
export async function availableModels(fetchFn: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const served = ((await atomicListing(fetchFn, env)) ?? []).map((m) => m.id)
  return [...new Set([...served, ...installedModels(atomicDataDir(env)).map((m) => m.id)])]
}

/** A model Atomic Chat itself has loaded right now: a second copy would not fit in memory beside it. */
function loadedInAtomic(data = atomicDataDir()): string | undefined {
  try {
    const state = JSON.parse(readFileSync(join(data, 'atomic-core', 'processes.json'), 'utf8')) as { processes?: { pid?: number; model_id?: string; provider?: string }[] }
    return state.processes?.find((p) => {
      if (!p.pid || !/llama|mlx|engine/.test(p.provider ?? '')) return false
      try {
        process.kill(p.pid, 0)
        return true
      } catch {
        return false
      }
    })?.model_id
  } catch {
    return undefined
  }
}

/** How the engine's command line is run; tests stand in for it. */
export const runner = {
  run: (bin: string, args: string[], timeout: number): Promise<string> =>
    new Promise((done, fail) => {
      execFile(bin, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (e, out, err) => (e ? fail(new Error((err || e.message).trim().split('\n').slice(-3).join(' '))) : done(out)))
    }),
  /** Detached: it has to finish even when AgentDeck is quitting. */
  leave: (bin: string, args: string[]): void => {
    spawn(bin, args, { detached: true, stdio: 'ignore', windowsHide: true })
      .on('error', () => undefined)
      .unref()
  }
}

const core = (bin: string, args: string[], timeout: number): Promise<string> => runner.run(bin, [...args, '--data-folder', ownDir()], timeout)

/** AgentDeck's own engine, when it is up. */
async function ours(bin: string, fetchFn: typeof fetch): Promise<Endpoint | null> {
  if (!existsSync(ownDir())) return null
  try {
    const s = JSON.parse(await core(bin, ['server', 'status', '--json'], 15_000)) as { running?: boolean; url?: string }
    if (!s.running || !s.url) return null
    const at = new URL(s.url)
    const r = await fetchFn(`${s.url}/models`, { signal: AbortSignal.timeout(3000) })
    const body = (await r.json()) as { data?: { id?: string; context_length?: number }[] }
    return { url: at.origin, prefix: at.pathname.replace(/\/$/, ''), key: '', models: (body.data ?? []).flatMap((m) => (m.id ? [{ id: m.id, ...(m.context_length && { window: m.context_length }) }] : [])) }
  } catch {
    return null // status exits non-zero when nothing is served
  }
}

let starting: Promise<unknown> = Promise.resolve()
/** Sessions waiting for a model right now: they count as using the engine. */
let waiting = 0

/**
 * Where to send this model's requests, starting Atomic's engine if nothing serves it yet. Loading a large model takes
 * minutes, so `loading` is told first. One start at a time.
 */
export function ensureModel(model: string, loading: (note: string) => void = () => undefined, fetchFn: typeof fetch = fetch): Promise<Endpoint> {
  const next = starting.then(
    () => ensure(model, loading, fetchFn),
    () => ensure(model, loading, fetchFn)
  )
  starting = next
  waiting++
  return next.finally(() => waiting--)
}

async function ensure(model: string, loading: (note: string) => void, fetchFn: typeof fetch): Promise<Endpoint> {
  clearTimeout(stopping)
  const served = await atomicListing(fetchFn)
  if (served?.some((m) => m.id === model)) {
    const s = atomicServer()
    return { url: s.url, prefix: s.prefix, key: s.key, models: served }
  }
  const c = coreBinary()
  const local = installedModels().find((m) => m.id === model)
  const engine = engineBinary()
  if (!c || !local || !engine) throw new Error(atomicDown())
  const running = await ours(c.bin, fetchFn)
  if (running?.models.some((m) => m.id === model)) return running
  const theirs = loadedInAtomic()
  if (theirs) throw new Error(`Atomic Chat has ${theirs} loaded. Turn on its Local API Server, or unload the model in Atomic Chat, so it is not loaded twice.`)
  loading(`Loading ${model} with Atomic Chat's engine. A large model takes a few minutes the first time.`)
  mkdirSync(ownDir(), { recursive: true })
  // No error reports from AgentDeck's copy of the core.
  await core(c.bin, ['telemetry', 'off'], 15_000).catch(() => undefined)
  await core(
    c.bin,
    ['serve', model, '--model-path', local.file, '--bin', engine, '--resources-dir', c.resources, '--port', '0', '--ctx-size', String(ENGINE_WINDOW), '--timeout', '600', '--detach', '--json'],
    660_000
  )
  const up = await ours(c.bin, fetchFn)
  if (!up) throw new Error(`Atomic Chat's engine did not start ${basename(local.file)}.`)
  return up
}

let stopping: NodeJS.Timeout | undefined

/** Unloads the model and ends the engine AgentDeck started, so its memory is free again. */
export function stopEngine(): void {
  clearTimeout(stopping)
  const c = coreBinary()
  if (!c || !existsSync(ownDir())) return
  runner.leave(c.bin, ['shutdown', '--data-folder', ownDir()])
}

/** Stops the engine a little after it was last needed, so a restart or a handoff does not load the model again. */
export function stopEngineSoon(stillUsed: () => boolean, after = 120_000): void {
  clearTimeout(stopping)
  stopping = setTimeout(() => {
    if (waiting) stopEngineSoon(stillUsed, after)
    else if (!stillUsed()) stopEngine()
  }, after)
  stopping.unref?.()
}
