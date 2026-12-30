// @vitest-environment node
// The app's approval key: made here, kept only encrypted, and only known actions reach the server.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HelpAction, HelpTeam } from '../../shared/help'
import { HelpApprovals, helpDo, helpMcp, helpNotes, helpPrompt, helpTeams, type HelpSource, type Vault } from './help'

const dirs: string[] = []
const file = () => {
  dirs.push(mkdtempSync(join(tmpdir(), 'help-')))
  return join(dirs.at(-1)!, 'help-approvals.json')
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

const vault = (on = true): Vault => ({
  isEncryptionAvailable: () => on,
  encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 7)),
  decryptString: (d) => Buffer.from([...d].map((b) => b ^ 7)).toString()
})
const source = (more: Partial<HelpSource> = {}): HelpSource => ({
  id: 't',
  name: 'Acme',
  helpInApp: async () => true,
  helpUrl: async () => 'https://team.test/board#help',
  helpServer: () => 'https://team.test',
  helpCall: vi.fn(async () => ({ asked: [] })) as unknown as HelpSource['helpCall'],
  ...more
})

const AT = 'https://team.test'

describe('the approval key', () => {
  it('is written only encrypted, and gives the page its hash and a long code', () => {
    const path = file()
    const made = new HelpApprovals(path, vault()).offer('t', AT)
    const secret = new HelpApprovals(path, vault()).secret('t', AT)!
    expect(made.hash).toBe(createHash('sha256').update(secret).digest('hex'))
    expect(made.code.replace(/-/g, '')).toBe(made.hash.slice(0, 16).toUpperCase())
    expect(made.code).toMatch(/^(\w{4}-){3}\w{4}$/)
    expect(readFileSync(path, 'utf8')).not.toContain(secret)
    expect(new HelpApprovals(path, vault()).offer('t', AT)).toEqual(made)
  })

  it('goes to the server it was made for and no other, whatever the team’s file says later', () => {
    const keys = new HelpApprovals(file(), vault())
    const first = keys.offer('t', AT)
    const secret = keys.secret('t', AT)
    expect(keys.secret('t', 'http://127.0.0.1:9999')).toBeUndefined()
    expect(keys.offer('t', 'http://127.0.0.1:9999').hash).not.toBe(first.hash)
    expect(keys.secret('t', 'http://127.0.0.1:9999')).not.toBe(secret)
  })

  it('is not written where the keychain cannot keep others out, and a damaged file is no key', () => {
    for (const keys of [(p: string) => new HelpApprovals(p, vault(false)), (p: string) => new HelpApprovals(p, vault(), { keep: false })]) {
      const path = file()
      const held = keys(path)
      held.offer('t', AT)
      expect(held.secret('t', AT)).toBeTruthy()
      expect(new HelpApprovals(path, vault()).secret('t', AT)).toBeUndefined()
    }
    const path = file()
    writeFileSync(path, 'not json')
    expect(new HelpApprovals(path, vault()).secret('t', AT)).toBeUndefined()
    writeFileSync(path, JSON.stringify({ t: 'x' }))
    expect(new HelpApprovals(path, { ...vault(), decryptString: () => { throw new Error('locked') } }).secret('t', AT)).toBeUndefined()
  })

  it('is not used at all while the app can be driven from outside, and goes when the team is left', () => {
    const path = file()
    let driven = false
    const keys = new HelpApprovals(path, vault(), { unsafe: () => (driven ? 'remote debugging' : null) })
    keys.offer('t', AT)
    driven = true
    expect(keys.secret('t', AT)).toBeUndefined()
    expect(() => keys.offer('t', AT)).toThrow('remote debugging')
    driven = false
    keys.forget('t')
    expect(keys.secret('t', AT)).toBeUndefined()
    expect(readFileSync(path, 'utf8')).not.toContain('"t"')
  })
})

describe('help through the app', () => {
  it('lists the teams that can show it, and says why one failed', async () => {
    const teams = [source(), source({ id: 'old', helpInApp: async () => false }), source({ id: 'gone', helpInApp: async () => { throw new Error('no answer') } }), source({ id: 'down', name: 'Down', helpCall: async () => { throw new Error('Cannot reach down.test') } })]
    expect(await helpTeams(teams, new HelpApprovals(file(), vault()))).toEqual([
      { id: 't', name: 'Acme', server: 'https://team.test', data: { asked: [] } },
      { id: 'down', name: 'Down', error: 'Cannot reach down.test' }
    ])
  })

  it('follows the server’s switch, and remembers it for when the server is out of reach', async () => {
    const keys = new HelpApprovals(file(), vault())
    const had = new Set<string>()
    const away = source({ helpInApp: async () => { throw new Error('no answer') } })
    expect(await helpTeams([away], keys, had)).toEqual([])
    await helpTeams([source()], keys, had)
    expect(await helpTeams([away], keys, had)).toEqual([{ id: 't', name: 'Acme', error: 'no answer' }])
    expect(await helpTeams([source({ helpInApp: async () => false })], keys, had)).toEqual([])
    expect(await helpTeams([away], keys, had)).toEqual([])
  })

  it('sends only the actions it knows, with the key', async () => {
    const keys = new HelpApprovals(file(), vault())
    keys.offer('t', AT)
    const team = source()
    await helpDo(team, keys, 'approve', { id: '1' })
    expect(team.helpCall).toHaveBeenCalledWith('/approve', keys.secret('t', AT), { id: '1' })
    await helpDo(team, keys, 'notify', undefined)
    expect(team.helpCall).toHaveBeenLastCalledWith('/notify', keys.secret('t', AT), {})
    expect(() => helpDo(team, keys, '../members' as HelpAction, {})).toThrow('Unknown action')
  })
})

describe('telling the person about help', () => {
  const base = { repo: 'github.com/acme/shop', tags: ['figma'], expiresAt: new Date().toISOString() }
  const data = {
    toHelp: [
      { ...base, id: 'a', from: 'Dana', state: 'open', need: 'SECRET TEXT' },
      { ...base, id: 'b', from: 'Lior', state: 'chosen', need: 'SECRET TEXT' },
      { ...base, id: 'c', from: 'Gil', state: 'drafted' },
      { ...base, id: 'd', from: 'Tal', state: 'approved' }
    ],
    asked: [
      { ...base, id: 'e', need: 'x', state: 'waiting', offers: [] },
      { ...base, id: 'f', need: 'x', state: 'open', offers: [{ member_id: 'n', name: 'Noa', state: 'offered' }] },
      { ...base, id: 'g', need: 'x', state: 'open', offers: [{ member_id: 'n', name: 'Noa', state: 'sent' }] }
    ]
  } as unknown as HelpTeam['data']

  it('says each step once, with no teammate’s words', () => {
    const seen = new Set<string>()
    const notes = helpNotes([{ id: 't', name: 'Acme', data }, { id: 'u', name: 'Down', error: 'x' }], seen)
    expect(notes.map((n) => n.command.id)).toEqual(['a', 'b', 'c', 'e', 'f', 'g'])
    expect(notes[1]).toEqual({ kind: 'team', title: 'Lior asks for your help: approve it?', body: 'figma · Acme. Open Help.', command: { type: 'help', id: 'b', team: 't' } })
    expect(JSON.stringify(notes)).not.toContain('SECRET')
    expect(helpNotes([{ id: 't', name: 'Acme', data }], seen)).toEqual([])
  })

  it('starts a helping session with our words, and the team server’s tools for it alone', () => {
    const prompt = helpPrompt('12-ab"; rm')
    expect(prompt).toContain('I approved helping a teammate.')
    expect(prompt).toContain('request_id 12-abrm ')
    expect(JSON.parse(helpMcp('https://team.test/', 'adt_made_up'))).toEqual({ mcpServers: { 'agentdeck-team': { type: 'http', url: 'https://team.test/mcp', headers: { Authorization: 'Bearer adt_made_up' } } } })
  })
})
