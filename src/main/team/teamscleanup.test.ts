// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

type Teams = { cleanUp: () => Promise<void> }
const load = async () => (await import('../../../server/teams.mjs' as string)) as { teamsServer: (o: object) => Teams }

describe('the clean-up of several teams', () => {
  it('tells the host’s onError about a team it could not clean, and nothing else', async () => {
    const { teamsServer } = await load()
    const storage = d1(openD1())
    const pool = { ...storage, query: (sql: string, values?: unknown[]) => (sql.includes('from server_teams') ? Promise.resolve({ rows: [{ slug: 'two', name: 'Two' }] }) : storage.query(sql, values)) }
    const onError = vi.fn()
    const logged = vi.spyOn(console, 'error')
    await teamsServer({ pool, open: async () => Promise.reject(new Error('no storage')), onError }).cleanUp()
    expect(onError.mock.calls.map(([e]) => (e as Error).message)).toEqual(['clean-up of two: no storage'])
    expect(logged).not.toHaveBeenCalled()
  })
})
