// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JavaScript server
import { teamServer } from '../../../server/core.mjs'
// @ts-expect-error plain JavaScript server
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'
import type { TeamConfig } from '../../shared/types'
import { Credentials, withFileLock } from './credentials'
import { decodeInvite } from './invite'
import { Team } from './index'

const OWNER = 'o'.repeat(40)
const BASE = 'https://team.test'
const folder = () => mkdtempSync(join(tmpdir(), 'cred-'))
const config = (more: Partial<TeamConfig>): TeamConfig => ({ backend: 'selfhosted', user: 'a', url: BASE, ...more })
const store = (saved: () => TeamConfig | null = () => null) => ({ lockFile: join(folder(), 'lock'), saved, save: vi.fn() })

function serve() {
  const server = teamServer({ pool: d1(openD1()), adminTokens: [OWNER] })
  const paths: string[] = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => (paths.push(new URL(url).pathname), server.fetch(new Request(url, init), { address: '192.0.2.1' })))
  return paths
}

afterEach(() => vi.unstubAllGlobals())

describe('the app’s sign-in to a team server', () => {
  it('swaps the server token for a rotating pair, joins with a code once, and refreshes before it runs out', async () => {
    const paths = serve()
    const [ownerHome, danaHome] = [folder(), folder()]
    const owner = new Team(ownerHome)
    await owner.setConfig(config({ token: OWNER }))
    expect(owner.config.token).toMatch(/^at_/)
    expect(owner.config.refreshToken).toMatch(/^rt_/)
    const code = await owner.invite('Dana')
    expect(decodeInvite(code).token).toMatch(/^inv_/)

    const dana = new Team(danaHome)
    await dana.join(code, 'Dana')
    expect(dana.config.token).toMatch(/^at_/)
    await expect(new Team(folder()).join(code, 'Eve')).rejects.toThrow(/already used or has expired/)

    const [member] = await owner.members()
    expect(decodeInvite(await owner.reinvite(member.id)).token).toMatch(/^inv_/)
    expect(owner.mcpEndpoint()!.token).toBe('')
    expect(await owner.agentToken()).toMatch(/^agent_/)

    const before = dana.config.token
    dana.config.expiresAt = Date.now()
    await dana.info()
    expect(dana.config.token).not.toBe(before)
    expect(new Team(danaHome).config.token).toBe(dana.config.token) // saved
    expect(existsSync(join(danaHome, 'config.json.bak'))).toBe(false)

    // Refused before its time: one refresh, then the call goes through.
    dana.config.token = 'at_stale'
    writeFileSync(join(danaHome, 'config.json'), JSON.stringify(dana.config))
    paths.length = 0
    await dana.info()
    expect(paths).toContain('/v1/session/refresh')
  })

  it('writes only the sign-in into the shared file, never brings a left team back, and signs out on the server', async () => {
    serve()
    const home = folder()
    const app = new Team(home)
    await app.setConfig(config({ token: OWNER }))
    const file = join(app.dir, 'config.json')
    const hook = new Team(home)
    // The app renames the team while the hook still holds the older copy, then the hook refreshes.
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), team: 'Renamed', expiresAt: 0 }))
    ;(hook.config as TeamConfig).expiresAt = 0
    await hook.members()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ team: 'Renamed', token: hook.config.token })

    const before = hook.config.token!
    await hook.signOut()
    const who = await fetch(`${BASE}/v1/whoami`, { headers: { authorization: `Bearer ${before}` } })
    expect(who.status).toBe(401)

    const late = new Team(home)
    rmSync(app.dir, { recursive: true, force: true })
    late.config.expiresAt = 0
    await late.members().catch(() => {})
    expect(existsSync(file)).toBe(false)
  })

  it('takes what another process wrote instead of refreshing again', async () => {
    const paths = serve()
    const mine = config({ token: 'at_old', refreshToken: 'rt_old', expiresAt: 0 })
    const theirs = config({ token: 'at_new', refreshToken: 'rt_new', expiresAt: Date.now() + 3_600_000 })
    expect(await new Credentials(mine, store(() => theirs)).token(BASE)).toBe('at_new')
    expect(paths).toEqual([])
  })

  it('leaves the token as it is on a server without rotating sign-ins, and asks only once', async () => {
    const get = vi.fn(async () => new Response('{}', { status: 404 }))
    vi.stubGlobal('fetch', get)
    const c = new Credentials(config({ token: 'long-lived' }), store())
    expect([await c.token(BASE), await c.token(BASE)]).toEqual(['long-lived', 'long-lived'])
    expect(get).toHaveBeenCalledTimes(1)
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))
    expect(await new Credentials(config({ token: 'other' }), store()).token(BASE)).toBe('other')
  })

  it('says why when a sign-in has ended or the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'this sign-in has ended' }, { status: 401 })))
    await expect(new Credentials(config({ token: 'at_x', refreshToken: 'rt_x' }), store()).token(BASE)).rejects.toThrow('this sign-in has ended')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 500 })))
    await expect(new Credentials(config({ token: 'inv_x' }), store()).token(BASE)).rejects.toThrow('sign-in failed')
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    await expect(new Credentials(config({ token: 'inv_x' }), store()).token(BASE)).rejects.toThrow('Cannot reach team.test')
  })

  it('lets one holder in at a time, and ignores a lock left by a dead process', async () => {
    const file = join(folder(), 'lock')
    const order: string[] = []
    await Promise.all(['a', 'b'].map((n) => withFileLock(file, async () => void (order.push(`${n} in`), await new Promise((r) => setTimeout(r, 20)), order.push(`${n} out`)), 5)))
    expect(order).toEqual(['a in', 'a out', 'b in', 'b out'])
    writeFileSync(file, '')
    utimesSync(file, new Date(0), new Date(0))
    expect(await withFileLock(file, async () => 'ran', 5)).toBe('ran')
    await expect(withFileLock(join(folder(), 'no', 'such', 'dir'), async () => 1)).rejects.toThrow(/ENOENT/)
  })
})
