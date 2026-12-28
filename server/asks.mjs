// Asking a teammate to review a pull request. A person sends it, to one person; it carries the repository, the pull
// request's address and the session's shared title, and stays until the one asked (or the asker) closes it.
import { randomUUID } from 'node:crypto'

const OPEN_PER_PAIR = 20
const PR = /^https:\/\/[^\s<>"'`]{1,490}$/

export function askRoutes({ pool, body, HttpError, ownerOf, uid, line, teamName }) {
  const teammates = async (who) => {
    const { rows } = await pool.query('select id, name from members where revoked_at is null order by name limit 500')
    // Whoever holds the server's own token is not in the members table.
    return [{ id: 'admin', name: `${teamName} admin` }, ...rows].filter((r) => r.id !== ownerOf(who))
  }
  return {
    'GET /v1/teammates': async (_req, _url, who) => teammates(who),

    'POST /v1/review-asks': async (req, _url, who) => {
      const { to, repo, pr, title } = await body(req)
      if (typeof pr !== 'string' || !PR.test(pr)) throw new HttpError(400, 'invalid pr')
      if (!(await teammates(who)).some((t) => t.id === to)) throw new HttpError(404, 'no such teammate')
      const ask = [ownerOf(who), to, line(repo, 'repo', 300), pr, line(title, 'title', 200)]
      // Asking again about the same pull request replaces the earlier ask.
      await pool.query('delete from review_asks where from_id = $1 and to_id = $2 and url = $3', [ask[0], to, pr])
      const { rows } = await pool.query('select id from review_asks where from_id = $1 and to_id = $2 limit $3', [ask[0], to, OPEN_PER_PAIR])
      if (rows.length >= OPEN_PER_PAIR) throw new HttpError(429, 'they already have many open asks from you')
      const id = randomUUID()
      await pool.query('insert into review_asks (id, from_id, to_id, repo, url, title, from_name) values ($1, $2, $3, $4, $5, $6, $7)', [id, ...ask, who.name])
      return { id }
    },

    'GET /v1/review-asks': async (_req, _url, who) => {
      const { rows } = await pool.query('select id, from_name, repo, url, title, created_at from review_asks where to_id = $1 order by created_at desc limit 100', [ownerOf(who)])
      return rows.map((r) => ({ id: r.id, from: r.from_name, repo: r.repo, pr: r.url, title: r.title, createdAt: r.created_at.toISOString() }))
    },

    'POST /v1/review-asks/done': async (req, _url, who) => {
      const { id } = await body(req)
      await pool.query('delete from review_asks where id = $1 and (to_id = $2 or from_id = $2)', [uid(id), ownerOf(who)])
      return { ok: true }
    }
  }
}
