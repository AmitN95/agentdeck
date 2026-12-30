// Private copies of a person's own agents and profiles. Every query is by owner: nobody else, the admin included, can list, read,
// change or remove them through this server (whoever runs the database can read it, as with everything else here).
import { stored } from './input.mjs'

/**
 * The member's id; the server token's own hash, so two of them never see each other's agents. Not of the token that was
 * sent: the app's changes every hour, and the hash is the same whether it sends that or the server's own.
 */
export const agentOwner = (who) => who.id ?? `admin:${who.adminHash ?? who.keyHash}`

function privateRoutes({ pool, body, HttpError }, { path, table, what, max, chars, valid }) {
  const id = (v) => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(v)) throw new HttpError(400, 'invalid id')
    return v
  }
  return {
    [`GET ${path}`]: async (_req, _url, who) => {
      const { rows } = await pool.query(`select def from ${table} where owner = $1 order by id`, [agentOwner(who)])
      return rows.map((r) => r.def)
    },

    [`PUT ${path}`]: async (req, _url, who) => {
      const def = await body(req)
      const key = id(def.id)
      const text = stored(def)
      if (Array.isArray(def) || typeof def.title !== 'string' || !valid(def) || text.length > chars)
        throw new HttpError(400, `invalid ${what}`)
      const mine = agentOwner(who)
      const { rows } = await pool.query(`select count(*)::int as n from ${table} where owner = $1 and id <> $2`, [mine, key])
      if (rows[0].n >= max) throw new HttpError(429, `you can keep ${max} ${what}s here`)
      await pool.query(
        `insert into ${table} (owner, id, def) values ($1, $2, $3) on conflict (owner, id) do update set def = excluded.def, updated_at = now()`,
        [mine, key, text]
      )
      return { ok: true }
    },

    [`POST ${path}/remove`]: async (req, _url, who) => {
      const { id: key } = await body(req)
      await pool.query(`delete from ${table} where owner = $1 and id = $2`, [agentOwner(who), id(key)])
      return { ok: true }
    }
  }
}

export const agentRoutes = (deps) =>
  privateRoutes(deps, { path: '/v1/agents', table: 'agent_defs', what: 'agent', max: 200, chars: 40_000, valid: (d) => Array.isArray(d.checklist) })

export const profileRoutes = (deps) =>
  privateRoutes(deps, { path: '/v1/profiles', table: 'profile_defs', what: 'profile', max: 50, chars: 300_000, valid: (d) => typeof d.instructions === 'string' })
