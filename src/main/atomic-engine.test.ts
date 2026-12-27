import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { availableModels, engineBinary, installedModels } from './atomic-engine'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'engine-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const put = (file: string, text = 'x') => {
  mkdirSync(dirname(join(dir, file)), { recursive: true })
  writeFileSync(join(dir, file), text)
}

describe('running a downloaded Atomic model', () => {
  it('lists the chat models whose file is there, and offers them with the server off', async () => {
    put('llamacpp/models/org/coder/coder.gguf')
    put('llamacpp/models/org/coder/model.yml', 'embedding: false\nmodel_path: llamacpp/models/org/coder/coder.gguf\nname: org/coder\n')
    put('llamacpp/models/org/embed/model.yml', 'embedding: true\nmodel_path: llamacpp/models/org/coder/coder.gguf\nname: org/embed\n')
    put('llamacpp/models/org/gone/model.yml', 'model_path: llamacpp/models/org/gone/gone.gguf\nname: org/gone\n')
    put('llamacpp/models/org/out/model.yml', 'model_path: ../../etc/x.gguf\nname: org/out\n')
    expect(installedModels(dir).map((m) => m.id)).toEqual(['org/coder'])
    const off = (async () => Promise.reject(new Error('refused'))) as typeof fetch
    expect(await availableModels(off, { AGENTDECK_ATOMIC_DIR: dir })).toEqual(['org/coder'])
  })

  it('takes the newest engine Atomic downloaded', () => {
    put('llamacpp-upstream/backends/b900/macos-arm64/build/bin/llama-server')
    put('llamacpp-upstream/backends/b13710/macos-arm64/build/bin/llama-server')
    expect(engineBinary(dir, 'darwin')).toContain('b13710')
  })
})
