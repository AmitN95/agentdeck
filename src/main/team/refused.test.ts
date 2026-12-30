import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { apply } from '../backup'
import { Inbox } from '../inbox'
import { refusedNote } from '../notify'
import { SessionManager } from '../sessions'
import { writeBackup } from '../../shared/lessons'
import { plainly, refusedForGood } from './backend'
import { handle } from './mcp'
import { Team } from './index'
import { Teams } from './registry'

// A team server that will not take a lesson that looks like a key, and answers as told otherwise.
let server: Server
let url = ''
let status = 200
let room = Infinity
let paced = 0
const SAID = 'this looks like a key or a password; take it out and save again'
let taken: string[] = []

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const reply = (code: number, data: unknown) => (res.writeHead(code, { 'content-type': 'application/json' }), res.end(JSON.stringify(data)))
      const u = new URL(req.url ?? '/', 'http://x')
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
      if (u.pathname === '/v1/whoami') return reply(200, { ok: true, role: 'member', name: 'Dana', team: 'Acme', review: true })
      if (u.pathname === '/v1/repos') return reply(200, { rules: [] })
      if (req.method === 'POST' && (u.pathname === '/v1/learnings' || u.pathname === '/v1/decisions')) {
        if (status !== 200) return reply(status, { error: 'not now' })
        if (body.repo === 'github.com/closed/repo') return reply(403, { error: `you have no access to ${body.repo} in this team; ask one of its admins` })
        if (body.repo === 'github.com/other/repo') return reply(403, { error: 'this team accepts only the repositories its admin listed' })
        if (room-- <= 0) return (paced++, reply(429, { error: 'you have added too many lessons; try again later' }))
        if (/sk-secret/.test(body.text)) return reply(400, { error: SAID })
        taken.push(body.text)
        return reply(200, { ok: true })
      }
      reply(200, [])
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))
beforeEach(() => {
  status = 200
  room = Infinity
  paced = 0
  taken = []
})

const REPO = 'github.com/acme/app'
const member = () => {
  const home = mkdtempSync(join(tmpdir(), 'adk-refused-'))
  writeFileSync(join(home, 'config.json'), JSON.stringify({ backend: 'selfhosted', user: 'dana', url, token: 't' }))
  return new Team(home)
}
const input = (text: string) => ({ repo: REPO, text, session: 's', agent: 'claude' as const })
const entry = (text: string) => ({ id: crypto.randomUUID(), repo: REPO, kind: 'decision' as const, subject: 's', text, actor: 'dana', by: 'person' as const, at: new Date().toISOString() })

describe('a lesson the team will never take', () => {
  it('is not queued when a person saves it: they get the server’s words', async () => {
    const t = member()
    // The server's words alone, with no address or status in front.
    await expect(t.addLearning(input('key sk-secret'))).rejects.toMatchObject({ message: SAID })
    expect(t.status()).toMatchObject({ ok: true, pending: 0 })
  })

  it('is not queued when an agent suggests it, and the agent is told', async () => {
    const t = member()
    await expect(t.suggestLesson(input('key sk-secret'))).rejects.toThrow(SAID)
    const answer = await handle(t, { session: 's', repo: REPO, agent: 'claude' } as never, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_lesson', arguments: { text: 'key sk-secret' } } })
    expect(JSON.stringify(answer)).toContain(SAID)
    expect(t.status().pending).toBe(0)
  })

  it.each([401, 403, 404, 429, 500])('but a %i answer still queues it', async (code) => {
    const t = member()
    status = code
    await t.addLearning(input('fine'))
    expect(t.status().pending).toBe(1)
  })

  it('leaves the queue once refused there, and the person is told which and why', async () => {
    const t = member()
    status = 500
    await t.addLearning(input('key sk-secret'))
    await t.addLearning(input('a good one'))
    await t.record(entry('decided sk-secret'))
    status = 200
    // Nobody to tell (the hooks' process): nothing is dropped.
    expect(await t.flush()).toBe(2)
    const told: string[][] = []
    t.onRefused = (...about) => told.push(about)
    expect(await t.flush()).toBe(0)
    expect(told.map(([what, text, why]) => [what, text, why === SAID])).toEqual([
      ['lesson', 'key sk-secret', true],
      ['history entry', 'decided sk-secret', true]
    ])
    expect(taken).toEqual(['a good one'])
    // A history entry refused at once is told too, and not queued.
    await t.record(entry('again sk-secret'))
    expect(told).toHaveLength(3)
    expect(t.status()).toMatchObject({ ok: true, pending: 0 })
  })

  it('does not stop the rest of an imported backup, and is counted', async () => {
    const t = member()
    const file = join(mkdtempSync(join(tmpdir(), 'adk-refused-file-')), 'b.md')
    const lessons = ['one', 'key sk-secret', 'two'].map((text) => ({ ...input(text), id: crypto.randomUUID(), author: 'dana', createdAt: new Date().toISOString() }))
    writeFileSync(file, writeBackup({ exportedAt: new Date().toISOString(), teams: [{ id: 'a', name: 'Acme', lessons }] } as never))
    const teams = { has: () => true, get: () => t } as unknown as Teams
    expect(await apply(teams, file, { a: 'x' }, {})).toEqual({ added: 2, replaced: 0, kept: 0, refused: 1, queued: 0, waiting: 0 })
    expect(taken).toEqual(['one', 'two'])
  })

  const backup = (lessons: { repo: string; text: string }[]) => {
    const file = join(mkdtempSync(join(tmpdir(), 'adk-refused-file-')), 'b.md')
    const rows = lessons.map((l) => ({ ...input(l.text), repo: l.repo, id: crypto.randomUUID(), author: 'dana', createdAt: new Date().toISOString() }))
    writeFileSync(file, writeBackup({ exportedAt: new Date().toISOString(), teams: [{ id: 'a', name: 'Acme', lessons: rows }] } as never))
    return file
  }
  const restoring = (t: Team, file: string) => apply({ has: () => true, get: () => t } as unknown as Teams, file, { a: 'x' }, {})

  it('goes on past a repository the person’s groups leave out', async () => {
    const t = member()
    const file = backup([{ repo: REPO, text: 'one' }, { repo: 'github.com/closed/repo', text: 'theirs' }, { repo: REPO, text: 'two' }])
    expect(await restoring(t, file)).toEqual({ added: 2, replaced: 0, kept: 0, refused: 1, queued: 0, waiting: 0 })
    expect(taken).toEqual(['one', 'two'])
  })

  // The team's creator asked for a second person: the server keeps the lesson and answers `waiting`.
  it('says when somebody else has to approve what was restored or changed', async () => {
    const home = mkdtempSync(join(tmpdir(), 'adk-second-'))
    writeFileSync(join(home, 'config.json'), JSON.stringify({ backend: 'selfhosted', user: 'dana', url: 'https://second.test', token: 't' }))
    const stored: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', async (at: string, init: RequestInit = {}) => {
      const path = new URL(at).pathname
      if (path === '/v1/whoami') return Response.json({ ok: true, role: 'admin', name: 'dana', team: 'Acme', features: ['lessons', 'review'] })
      if (path === '/v1/learnings/decide') return Response.json({ ok: true, kind: 'edited', ...((JSON.parse(String(init.body)) as { text?: string }).text === 'changed' && { waiting: true }) })
      if (path === '/v1/learnings' && init.method === 'POST') return stored.push(JSON.parse(String(init.body))), Response.json({ ok: true, waiting: true })
      return Response.json(path === '/v1/learnings' ? stored : {})
    })
    try {
      const t = new Team(home)
      expect(await restoring(t, backup([{ repo: REPO, text: 'one' }, { repo: REPO, text: 'two' }]))).toMatchObject({ added: 2, refused: 0, waiting: 2 })
      const [one] = await t.learnings(REPO)
      expect(await t.decide(REPO, one.id, 'approve', 'changed')).toBe(true)
      expect(await t.decide(REPO, one.id, 'reject')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps what an import is too fast for, and sends it later', async () => {
    const t = member()
    room = 1
    const file = backup(['one', 'two', 'three'].map((text) => ({ repo: REPO, text })))
    expect(await restoring(t, file)).toEqual({ added: 3, replaced: 0, kept: 0, refused: 0, queued: 2, waiting: 0 })
    room = Infinity
    expect(await t.flush()).toBe(0)
    expect(taken).toEqual(['one', 'two', 'three'])
  })

  it('drops a queued lesson for a repository no longer theirs, and tells them', async () => {
    const t = member()
    status = 500
    await t.addLearning({ ...input('theirs'), repo: 'github.com/closed/repo' })
    await t.record({ ...entry('decided'), repo: 'github.com/closed/repo' })
    status = 200
    const told: string[] = []
    t.onRefused = (_what, text, why) => told.push(`${text}: ${why}`)
    expect(await t.flush()).toBe(0)
    expect(told).toEqual(['theirs', 'decided'].map((x) => `${x}: you have no access to github.com/closed/repo in this team; ask one of its admins`))
    expect(t.status()).toMatchObject({ ok: true, pending: 0 })
  })

  it('stops the pass at any 429, whatever its words', async () => {
    const t = member()
    status = 500
    for (const text of ['one', 'two', 'three']) await t.addLearning(input(text))
    status = 200
    room = 0
    await t.flush()
    expect(paced).toBe(1)
    expect(t.status().pending).toBe(3)
  })

  it('tells about a queued lesson of a repository the team does not accept', async () => {
    const t = member()
    status = 500
    await t.addLearning({ ...input('unlisted'), repo: 'github.com/other/repo' })
    status = 200
    const told: string[] = []
    t.onRefused = (_what, text) => told.push(text)
    expect(await t.flush()).toBe(0)
    expect(told).toEqual(['unlisted'])
  })

  it('does not stop the other notes a knowledge vault sends', async () => {
    const t = member()
    const told: string[] = []
    t.onRefused = (_what, text) => told.push(text)
    const shared: string[] = []
    const note = (id: string, body: string) => ({ id, project: REPO, title: id, body, agent: '', team: '' })
    const m = Object.create(SessionManager.prototype) as any
    Object.assign(m, {
      knowledge: { pendingShares: () => [note('bad', 'sk-secret'), note('good', 'fine')], pendingLessons: () => [], markShared: (id: string) => shared.push(id) },
      sessions: [{ repoKey: REPO, repo: '/nowhere', teamId: 'x' }],
      teams: { get: () => Object.assign(t, { id: 'x' }) },
      refreshLearnings: vi.fn(async () => '')
    })
    await m.shareKnowledge()
    expect(shared).toEqual(['bad', 'good'])
    expect(told).toEqual(['bad\nsk-secret'])
    expect(taken).toEqual(['good\nfine'])
  })

  it('sends the other notes when one team will not take a note for now', async () => {
    const note = (id: string, team: string) => ({ id, project: REPO, title: id, body: 'x', agent: '', team })
    const sent: string[] = []
    const stub = (id: string, addLearning: () => Promise<{ id: string }>) => ({ id, name: id, refreshRules: async () => {}, lockReason: () => '', addLearning })
    const teams: Record<string, object> = {
      reader: stub('reader', async () => Promise.reject(Object.assign(new Error('your sign-in can only read'), { status: 403 }))),
      writer: stub('writer', async () => ({ id: 'l1' }))
    }
    const m = Object.create(SessionManager.prototype) as any
    Object.assign(m, {
      knowledge: { pendingShares: () => [note('first', 'reader'), note('second', 'writer')], pendingLessons: () => [], markShared: (id: string) => sent.push(id) },
      sessions: ['reader', 'writer'].map((teamId) => ({ repoKey: REPO, repo: '/nowhere', teamId })),
      teams: { get: (id: string) => teams[id] },
      refreshLearnings: vi.fn(async () => '')
    })
    await m.shareKnowledge()
    expect(sent).toEqual(['second'])
  })

  it('is told about for every team, ones joined later too', async () => {
    const teams = new Teams(mkdtempSync(join(tmpdir(), 'adk-refused-teams-')))
    const told: string[] = []
    teams.tellRefused((team, _what, text) => told.push(`${team.name}: ${text}`))
    const added = await teams.add({ backend: 'selfhosted', user: 'dana', url, token: 't', team: 'Acme' })
    added.onRefused!('lesson', 'x', 'why')
    teams.get('personal').onRefused!('lesson', 'y', 'why')
    expect(told).toEqual(['Acme: x', 'Personal: y'])
  })

  it('never drops a notice that holds a refused text, for newer ones or Clear all', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'adk-refused-keep-')), 'n.json')
    const inbox = new Inbox(file)
    inbox.add(refusedNote('Acme', 'lesson', 'the only copy', 'why'))
    for (let i = 0; i < 120; i++) inbox.add({ kind: 'done', title: 't', body: 'b', command: { type: 'open-session', id: `${i}` } })
    expect(inbox.list()).toHaveLength(101)
    expect(new Inbox(file).list().at(-1)!.text).toBe('the only copy')
    inbox.dismiss()
    expect(inbox.list().map((n) => n.text)).toEqual(['the only copy'])
    inbox.dismiss(inbox.list()[0].id)
    expect(inbox.list()).toEqual([])
  })

  it('puts Supabase’s refusal in its own words', () => {
    expect(plainly(new Error('x.supabase.co answered 400: {"code":"23514","message":"too long"}')).message).toBe('too long')
  })

  it('keeps each refused text in its own notice', () => {
    const inbox = new Inbox(join(mkdtempSync(join(tmpdir(), 'adk-refused-inbox-')), 'n.json'))
    inbox.add(refusedNote('Acme', 'lesson', 'first', 'why'))
    inbox.add(refusedNote('Acme', 'lesson', 'second', 'why'))
    expect(inbox.list().map((n) => n.text)).toEqual(['second', 'first'])
  })

  it('tells a schema that is only out of date from a refusal', () => {
    const answered = (status: number, message: string) => Object.assign(new Error(message), { status })
    for (const code of [400, 413, 422]) expect(refusedForGood(answered(code, 'no'))).toBe(true)
    expect(refusedForGood(answered(400, 'x answered 400: {"code":"PGRST204"}'))).toBe(false)
    expect(refusedForGood(answered(400, 'x answered 400: invalid agent'))).toBe(false)
    expect(refusedForGood(new Error('Cannot reach x'))).toBe(false)
  })
})
