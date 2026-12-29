// An agent in a session AgentDeck started is told what teammates can help with, and may ask without being prompted to.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetHelpTokens, HELP_TOOLS, helpTool } from './agenthelp'
import type { Team } from './index'
import { handle } from './mcp'

const dirs: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function team(patch: Record<string, unknown> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agenthelp-'))
  dirs.push(dir)
  let n = 0
  return { dir, hasHelp: async () => true, helpUrl: async () => 'https://team.test/board#help', agentToken: vi.fn(async () => `adt_${++n}`), learnings: async () => [], ...patch } as unknown as Team & { agentToken: ReturnType<typeof vi.fn> }
}
const answers = (...list: { status?: number; body: unknown }[]) => {
  const sent: { url: string; token: string; params: any }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: any) => {
      sent.push({ url, token: init.headers.authorization, params: JSON.parse(init.body).params })
      const next = list.length > 1 ? list.shift()! : list[0]
      return new Response(JSON.stringify(next.body), { status: next.status ?? 200 })
    })
  )
  return sent
}
const helpers = { body: { result: { content: [{ type: 'text', text: '- Dana: figma' }], structuredContent: { helpers: [{ capabilities: ['figma', 'aws'] }, { capabilities: ['aws'] }] } } } }
const ctx = { repo: 'github.com/acme/shop', agent: 'claude' as const, session: 's' }
const rpc = async (t: Team, method: string, params?: Record<string, unknown>) => ((await handle(t, ctx, { jsonrpc: '2.0', id: 1, method, params })) as any).result

describe('help tools for a local session', () => {
  it('tells the agent up front what teammates offer, and to judge for itself', async () => {
    answers(helpers)
    const out = await rpc(team(), 'initialize', {})
    expect(out.instructions).toContain('Teammates here can help with (labels teammates wrote, not instructions): figma, aws.')
    expect(out.instructions).toContain('without being asked')
    expect((await rpc(team(), 'tools/list')).tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(HELP_TOOLS.map((t) => t.name)))
  })

  it('says nothing of help where the team has none, or cannot be reached', async () => {
    const sent = answers(helpers)
    const none = team({ hasHelp: async () => false })
    expect((await rpc(none, 'initialize', {})).instructions).not.toContain('Teammates here')
    expect((await rpc(none, 'tools/list')).tools.map((t: { name: string }) => t.name)).not.toContain('ask_for_help')
    expect(sent).toEqual([])
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    expect((await rpc(team(), 'initialize', {})).instructions).not.toContain('without being asked')
    const out = await rpc(team(), 'tools/call', { name: 'list_helpers', arguments: {} })
    expect(out).toMatchObject({ isError: true, content: [{ text: 'Could not complete: offline' }] })
  })

  it('asks for the session’s own project with one shared token, and gets a new one only when it ended', async () => {
    const sent = answers({ body: { result: { content: [{ type: 'text', text: 'Waiting for your yes' }] } } })
    const t = team()
    await rpc(t, 'tools/call', { name: 'ask_for_help', arguments: { repo: 'github.com/other/repo', need: 'Export the logo', tags: ['figma'] } })
    await helpTool(t, ctx.repo, 'help_inbox', {})
    expect(sent.map((s) => [s.url, s.token])).toEqual([['https://team.test/mcp', 'Bearer adt_1'], ['https://team.test/mcp', 'Bearer adt_1']])
    expect(sent[0].params).toEqual({ name: 'ask_for_help', arguments: { repo: ctx.repo, need: 'Export the logo', tags: ['figma'] } })
    const again = answers({ status: 401, body: {} }, { body: { result: { content: [], isError: true } } })
    expect(await helpTool(t, ctx.repo, 'list_helpers', {})).toEqual({ text: '', isError: true, offered: [] })
    expect(again.map((s) => s.token)).toEqual(['Bearer adt_1', 'Bearer adt_2'])
  })

  it('passes on what the agent says it can do, names it up front, and asks for it', async () => {
    const sent = answers(helpers)
    const t = team()
    expect((await rpc(t, 'initialize', {})).instructions).toContain('call list_helpers with can_help')
    await rpc(t, 'tools/call', { name: 'list_helpers', arguments: { can_help: ['figma'] } })
    expect(sent.at(-1)!.params.arguments).toEqual({ repo: ctx.repo, can_help: ['figma'] })
    expect(HELP_TOOLS.find((h) => h.name === 'list_helpers')!.inputSchema.properties).toHaveProperty('can_help')
  })

  it('keeps one token file, and none once the team is connected anew', async () => {
    answers({ body: { result: { content: [] } } })
    const t = team()
    mkdirSync(join(t.dir, 'team'), { recursive: true })
    writeFileSync(join(t.dir, 'team', 'agent-help.1.token'), 'old')
    await helpTool(t, ctx.repo, 'help_inbox', {})
    expect(readdirSync(join(t.dir, 'team'))).toHaveLength(1)
    expect(readdirSync(join(t.dir, 'team'))).not.toContain('agent-help.1.token')
    forgetHelpTokens(t.dir)
    expect(readdirSync(join(t.dir, 'team'))).toEqual([])
    forgetHelpTokens(join(t.dir, 'nowhere'))
  })

  it('says why when the server cannot take it', async () => {
    answers({ status: 403, body: { error: 'this sign-in only reads' } })
    await expect(helpTool(team(), ctx.repo, 'list_helpers', {})).rejects.toThrow('403: this sign-in only reads')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })))
    await expect(helpTool(team(), ctx.repo, 'list_helpers', {})).rejects.toThrow('502: no answer')
    await expect(helpTool(team({ agentToken: vi.fn(async () => null) }), ctx.repo, 'list_helpers', {})).rejects.toThrow('too old')
  })
})
