// A D1 database for the tests: the part of Cloudflare's API the server uses, over Node's own SQLite.
// Not for hosting a team: `npm run test:team:d1` can also run against a real D1 (see stacks.ts).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const MIGRATIONS = join(import.meta.dirname, '../../server/migrations/d1')
export const migrations = () => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(join(MIGRATIONS, f), 'utf8'))

/** file: where to keep it (memory by default). A new one gets the tables; `edit` changes their SQL first. */
export function openD1(file = ':memory:', edit = (sql) => sql) {
  const db = new DatabaseSync(file)
  if (!db.prepare("select 1 from sqlite_master where name = 'learnings'").get()) for (const sql of migrations()) db.exec(edit(sql))
  const changes = () => db.prepare('select total_changes() as n').get().n
  const run = ({ sql, params }) => {
    const before = changes()
    const results = db.prepare(sql).all(...params).map((r) => ({ ...r }))
    return { success: true, results, meta: { changes: changes() - before } }
  }
  const statement = (sql, params = []) => ({ sql, params, bind: (...p) => statement(sql, p), all: async () => run({ sql, params }) })
  return {
    prepare: (sql) => statement(sql),
    async batch(statements) {
      db.exec('begin immediate')
      try {
        const out = statements.map(run)
        db.exec('commit')
        return out
      } catch (e) {
        db.exec('rollback')
        throw e
      }
    },
    exec: (sql) => db.exec(sql),
    close: () => db.close()
  }
}
