// The team server's storage on Postgres. core.mjs says what a storage is; d1.mjs is the other one.
import { readFileSync } from 'node:fs'
import pg from 'pg'

/**
 * Connects, and brings the database to the current schema (safe to repeat).
 *
 * schema: keep everything in this schema instead (a further team on the same server, teams.mjs). fresh: it must be new.
 * ssl: unset = plain (Docker network, Cloud SQL socket); 'require' = encrypted (AWS RDS inside the VPC);
 * 'verify' = encrypted and the server certificate checked against the system CAs, or against `ca` (PEM) when given.
 */
export async function postgres({ url, max = 10, ssl = '', ca = '', schema, fresh = false }) {
  // A team's own schema and nothing else: without `public` in the path, its queries cannot reach another team's tables.
  const options = schema ? `-c search_path=${schema}` : undefined
  const pool = new pg.Pool({ connectionString: url, max, options, ssl: { require: { rejectUnauthorized: false }, verify: { rejectUnauthorized: true, ...(ca && { ca }) } }[ssl] })
  // A lost connection (the database restarting, a network drop) is logged, and the pool opens a new one: without these
  // listeners Node treats it as an unhandled error and stops the server.
  const lost = (e) => console.error('database connection lost:', e.message)
  pool.on('error', lost)
  pool.on('connect', (client) => client.on('error', lost))
  if (schema) {
    try {
      // A new team must not find tables already there, say from a backup: it would take over their members and sign-ins.
      await pool.query(`create schema ${fresh ? '' : 'if not exists '}${schema}`)
      // A DATABASE_URL with its own `options`, or a pooler that drops them, would send every team to the first one's tables.
      const { rows } = await pool.query('select current_schema() as name')
      if (rows[0].name !== schema) throw new Error(`this database connection ignores the search_path a team needs (got ${rows[0].name}): remove "options" from DATABASE_URL, or connect without the pooler`)
    } catch (e) {
      await pool.end()
      throw e
    }
  }
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))

  return {
    query: (text, params) => pool.query(text, params),

    /** Several statements in one transaction. With a lock, the next batch that asks for the same one waits for this one. */
    async batch(statements, { lock } = {}) {
      const db = await pool.connect()
      try {
        await db.query('begin')
        if (lock) await db.query('select pg_advisory_xact_lock(hashtext($1))', [lock])
        const results = []
        for (const [text, params] of statements) results.push(await db.query(text, params))
        await db.query('commit')
        return results
      } catch (e) {
        await db.query('rollback').catch(() => {})
        throw e
      } finally {
        db.release()
      }
    }
  }
}
