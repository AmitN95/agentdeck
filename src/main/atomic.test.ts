import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { atomicDown, atomicModels, atomicServer, AtomicChoices, atomicChats, atomicConversation, atomicDataDir, atomicPresence, atomicProject, AtomicThreads, LIVE_MS, type AtomicProject } from './atomic'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'atomic-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('Atomic Chat as an agent', () => {
  const state = (c: object) => writeFileSync(join(dir, 'local-api-server.json'), JSON.stringify(c))
  const serving = (data: object[], seen: string[] = []) =>
    (async (url: string, init?: RequestInit) => {
      seen.push(`${url} ${new Headers(init?.headers).get('authorization') ?? ''}`)
      return new Response(JSON.stringify({ data }))
    }) as typeof fetch

  it('reads where the Local API Server listens, and never a host that would leave the URL', () => {
    state({ host: '0.0.0.0', port: 4000, prefix: '/v1', requires_api_key: true })
    expect(atomicServer({ AGENTDECK_ATOMIC_DIR: dir })).toEqual({ url: 'http://127.0.0.1:4000', prefix: '/v1', key: '', needsKey: true })
    state({ host: 'evil.test/x?', port: 'no', prefix: 'x y' })
    expect(atomicServer({ AGENTDECK_ATOMIC_DIR: dir })).toMatchObject({ url: 'http://127.0.0.1:1337', prefix: '/v1' })
  })

  it('offers the chat models, never the embedding ones', async () => {
    const env = { AGENTDECK_ATOMIC_DIR: dir, ATOMIC_CHAT_API_KEY: 'k1' }
    const seen: string[] = []
    const fetchFn = serving([{ id: 'qwen3-coder', context_length: 65536 }, { id: 'bge', owned_by: 'embedding' }, { id: 'has space' }], seen)
    expect(await atomicModels(fetchFn, env)).toEqual(['qwen3-coder'])
    expect(seen[0]).toBe('http://127.0.0.1:1337/v1/models Bearer k1')
  })

  it('says why there is no model when the server is off or wants a key', async () => {
    const env = { AGENTDECK_ATOMIC_DIR: dir }
    const off = (async () => Promise.reject(new Error('refused'))) as typeof fetch
    expect(await atomicModels(off, env)).toEqual([])
    expect(atomicDown(env)).toContain('Local API Server')
    state({ requires_api_key: true })
    expect(atomicDown(env)).toContain('ATOMIC_CHAT_API_KEY')
  })
})

const said = (role: string, ...texts: string[]) => JSON.stringify({ role, content: texts.map((value) => ({ type: 'text', text: { value, annotations: [] } })) })
function thread(id: string, lines: string[], meta: object = {}, ageMs = 0): void {
  const at = join(dir, 'threads', id)
  mkdirSync(at, { recursive: true })
  writeFileSync(join(at, 'thread.json'), JSON.stringify({ id, title: `Title ${id}`, model: { id: 'org/qwen' }, ...meta }))
  writeFileSync(join(at, 'messages.jsonl'), lines.join('\n') + '\n')
  const when = new Date(Date.now() - ageMs)
  utimesSync(join(at, 'messages.jsonl'), when, when)
}
const shop: AtomicProject = { path: '/code/shop', name: 'shop', key: 'github.com/acme/shop', published: true, worktrees: '/trees/shop' }
const list = () => new AtomicThreads(() => dir).list()

describe('Atomic Chat conversations', () => {
  it('lists conversations with their state, and survives broken ones', () => {
    thread('asking', [said('user', 'hi')])
    thread('answered', [said('user', 'hi'), said('assistant', 'hello')], {}, 60_000)
    thread('old', [said('user', 'hi')], {}, LIVE_MS + 60_000)
    mkdirSync(join(dir, 'threads', 'empty'))
    thread('broken', [said('user', 'x')])
    writeFileSync(join(dir, 'threads', 'broken', 'thread.json'), '{')
    const chats = atomicChats(list(), [shop], {})
    expect(chats.map((c) => [c.id, c.status])).toEqual([['asking', 'running'], ['answered', 'waiting'], ['old', 'exited']])
    expect(new AtomicThreads(() => join(dir, 'nowhere')).list()).toEqual([])
  })

  it('shows the model that last replied, and how much it wrote', () => {
    const reply = (modelId: string, outputTokens: number, tokenSpeed: number) =>
      JSON.stringify({ role: 'assistant', content: [], metadata: { modelId, providerId: 'llamacpp-upstream', usage: { outputTokens }, tokenSpeed: { tokenSpeed } } })
    thread('switched', [said('user', 'a'), reply('org/first', 100, 30), said('user', 'b'), reply('org/second', 50, 12.4)])
    thread('silent', [said('user', 'a')], { model: { id: 'org/set', provider: 'mlx' } })
    const chats = Object.fromEntries(atomicChats(list(), [shop], {}).map((c) => [c.id, c]))
    expect(chats.switched).toMatchObject({ model: 'org/second', provider: 'llamacpp', replies: 2, written: 150, speed: 12 })
    expect(chats.silent).toMatchObject({ model: 'org/set', provider: 'mlx', replies: 0, written: 0, speed: 0 })
  })

  it('finds the project from the folder an agent conversation worked in, and your choice wins', () => {
    thread('in', [said('user', 'a')], { metadata: { kind: 'agent', agent: { cwd: '/code/shop/src' } } })
    thread('tree', [said('user', 'a')], { metadata: { agent: { cwd: '/trees/shop/fix' } } })
    thread('near', [said('user', 'a')], { metadata: { agent: { cwd: '/code/shop-old' } } })
    thread('plain', [said('user', 'a')])
    const by = (choices: Record<string, string>) => Object.fromEntries(atomicChats(list(), [shop], choices).map((c) => [c.id, [c.repoKey ?? null, c.auto, c.ignored]]))
    expect(by({})).toEqual({ in: [shop.key, true, false], tree: [shop.key, true, false], near: [null, false, false], plain: [null, false, false] })
    expect(by({ in: '', plain: shop.path })).toMatchObject({ in: [null, false, true], plain: [shop.key, false, false] })
  })

  it('remembers and forgets a choice', () => {
    const choices = new AtomicChoices(join(dir, 'atomic.json'))
    choices.set('a', '/code/shop')
    choices.set('b', '')
    choices.set('a', null)
    expect(choices.all()).toEqual({ b: '' })
  })

  it('tells teammates about live conversations on a project, never their titles', () => {
    thread('live', [said('user', 'my secret plan')], { model: { id: 'org/set', provider: 'mlx' } })
    thread('nowhere', [said('user', 'a')])
    const rows = atomicPresence(atomicChats(list(), [shop], { live: shop.path }), { user: 'Dana', machine: 'mac', cloud: false })
    expect(rows).toMatchObject([{ id: 'atomic-live', repo: shop.key, title: 'Atomic Chat', agent: 'mcp', status: 'running', model: 'org/set' }])
    expect(JSON.stringify(rows)).not.toContain('Title')
    expect(rows[0]!.branch).not.toBe('')
  })

  it('keeps what was said for past work, without tool traffic or secrets', () => {
    const conclusion = `Run the migration first. ${'x'.repeat(200)}`
    const agent = JSON.stringify({ role: 'assistant', content: [{ type: 'text', text: { value: 'Looking.'.repeat(40) } }, { type: 'tool_call', output: 'TOOL OUTPUT' }, { type: 'text', text: { value: conclusion } }] })
    const out = atomicConversation([said('user', 'why does it fail?'), agent, said('user', 'key: ghp_abcdefghijklmnopqrstuvwxyz0123456789'), 'not json'].join('\n'))
    expect(out).toBe(`You: why does it fail?\n\nAgent: ${conclusion}`)
  })

  it('follows the data folder chosen in Atomic Chat', () => {
    const app = join(dir, 'Library', 'Application Support')
    const chosen = join(dir, 'elsewhere')
    mkdirSync(join(app, 'Atomic-Chat'), { recursive: true })
    mkdirSync(chosen)
    expect(atomicDataDir({}, 'darwin', dir)).toBe(join(app, 'Atomic Chat', 'data'))
    writeFileSync(join(app, 'Atomic-Chat', 'settings.json'), JSON.stringify({ data_folder: chosen }))
    expect(atomicDataDir({}, 'darwin', dir)).toBe(chosen)
    expect(atomicDataDir({ AGENTDECK_ATOMIC_DIR: '/x' }, 'darwin', dir)).toBe('/x')
  })
})

it('a conversation in a repository inside another one belongs to the inner one', () => {
  const p = (path: string): AtomicProject => ({ path, worktrees: join(dir, 'trees', path) }) as AtomicProject
  const outer = p(join(dir, 'mono'))
  const inner = p(join(dir, 'mono', 'packages', 'shop'))
  const thread = { id: 't', cwd: join(dir, 'mono', 'packages', 'shop', 'src') } as Parameters<typeof atomicProject>[0]
  expect(atomicProject(thread, [outer, inner], {})).toEqual({ project: inner, auto: true, ignored: false })
  // Your own choice wins over the folder.
  expect(atomicProject(thread, [outer, inner], { t: outer.path })).toEqual({ project: outer, auto: false, ignored: false })
})
