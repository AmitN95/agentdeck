// @vitest-environment node
// Starting on Postgres: how the connection is protected, and one server at a time bringing the tables up to date.
import { describe, expect, it, vi } from 'vitest'
vi.mock('pg', () => ({ default: { Pool: class {}, types: { setTypeParser() {}, builtins: {} } } }))
// @ts-expect-error: the server is plain JavaScript
import { applySchema, sslOf } from '../../../server/postgres.mjs'

describe('DATABASE_SSL', () => {
  it('stops a server on a word it does not know, instead of not encrypting', () => {
    expect(sslOf(undefined)).toBeUndefined()
    expect(sslOf('')).toBeUndefined()
    expect(sslOf('require')).toEqual({ rejectUnauthorized: false })
    expect(sslOf('verify', 'CERT')).toEqual({ rejectUnauthorized: true, ca: 'CERT' })
    for (const wrong of ['true', 'verify-full', 'Require', 'constructor']) expect(() => sslOf(wrong), wrong).toThrow('DATABASE_SSL')
  })
})

/** Enough of a database for the schema step: it keeps settings, and says what shape its tables have. */
function database() {
  const state = { applied: 0, shape: 'none', stored: undefined as string | undefined, log: [] as string[], fail: [] as string[] }
  const query = async (sql: string, params: string[] = []) => {
    const word = sql === 'SCHEMA' ? sql : sql.split(' ')[0]
    state.log.push(sql.includes('advisory') ? 'lock' : word)
    if (sql === 'SCHEMA' || sql === 'NEWER') {
      const code = state.fail.shift()
      if (code) throw Object.assign(new Error(code), { code })
      state.applied++
      state.shape = sql
    }
    if (sql.includes('to_regclass')) return { rows: [{ there: state.shape !== 'none' }] }
    if (sql.startsWith('select value')) return { rows: state.stored ? [{ value: state.stored }] : [] }
    if (sql.startsWith('insert into team_settings')) state.stored = params[0]
    if (sql.includes('md5(')) return { rows: [{ shape: state.shape }] }
    if (sql.includes('current_schema() as name')) return { rows: [{ name: 'team_x' }] }
    return { rows: [] }
  }
  return { state, connect: async () => ({ query, release: () => state.log.push('release') }) }
}

describe('bringing the tables up to date', () => {
  const start = (db: object, more: object = {}) => applySchema(db, { sql: 'SCHEMA', wait: 0, ...more })

  it('takes the lock first, and leaves tables alone that are as they should be', async () => {
    const db = database()
    await start(db)
    expect(db.state.log.slice(0, 2)).toEqual(['begin', 'lock'])
    await start(db)
    expect(db.state.applied).toBe(1)
    // Another version of the file, or tables somebody changed (an older server, a restored backup), are brought up to date.
    await start(db, { sql: 'NEWER' })
    expect(db.state.applied).toBe(2)
    db.state.shape = 'restored'
    await start(db, { sql: 'NEWER' })
    expect(db.state.applied).toBe(3)
    expect(db.state.log.filter((l) => l === 'release')).toHaveLength(4)
  })

  it('tries again after a deadlock, and passes on any other error', async () => {
    const db = database()
    db.state.fail = ['40P01', '23505']
    await start(db)
    expect(db.state.applied).toBe(1)
    const broken = database()
    broken.state.fail = ['42601']
    await expect(start(broken)).rejects.toThrow('42601')
    expect(broken.state.log.slice(-2)).toEqual(['rollback', 'release'])
  })

  it('refuses a connection that would put a team in another team’s tables', async () => {
    await expect(start(database(), { schema: 'team_other' })).rejects.toThrow('search_path')
    await start(database(), { schema: 'team_x' })
  })
})
