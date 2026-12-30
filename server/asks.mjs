// Asking a teammate to review a pull request. A person sends it, to one person; it carries the repository, the pull
// request's address and the session's shared title, and stays until the one asked (or the asker) closes it.
import { randomUUID } from 'node:crypto'
import { normalizeRepo } from './mcp.mjs'

const OPEN_PER_PAIR = 20
/** A pull request on GitHub (also Enterprise), or a merge request on GitLab: host, project path, number. */
const PR = /^https:\/\/([a-z0-9.-]+)(?::\d{1,5})?\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:pull|(?:-\/)?merge_requests)\/\d{1,10}\/?$/i

/** The repository (host/owner/name) a pull or merge request address is in, or null when it is not one. Same rule as src/shared/asks.ts. */
export function pullRequestRepo(url) {
  const found = typeof url === 'string' && url.length <= 500 ? PR.exec(url) : null
  // A browser would take these steps out of the address, and open somewhere else than what was checked.
  if (!found || found[2].split('/').some((p) => p === '.' || p === '..')) return null
  return `${found[1]}/${found[2]}`.toLowerCase()
}

/**
 * The repository a request is about: the one it names, or else the one its address is in. Apps before 0.18 name the
 * session's, which is another for a fork or an SSH alias. Null when the address is not of a pull request.
 */
const repoOf = (url, named) => {
  const repo = pullRequestRepo(url)
  return repo === null || repo === normalizeRepo(named) ? repo && named : repo
}

/** creator: whether the team has a creator who signs in with the server's own token, and so is no member. */
export function askRoutes({ pool, body, HttpError, ownerOf, uid, line, teamName, maySee, notYours, creator: hasCreator = true }) {
  const teammates = async (who) => {
    const { rows } = await pool.query('select id, name, role from members where revoked_at is null order by name limit 500')
    const creator = hasCreator ? [{ id: 'admin', name: `${teamName} admin`, role: 'admin' }] : []
    return [...creator, ...rows].filter((r) => r.id !== ownerOf(who))
  }
  return {
    'GET /v1/teammates': async (_req, _url, who) => (await teammates(who)).map(({ id, name }) => ({ id, name })),

    'POST /v1/review-asks': async (req, _url, who) => {
      const { to, repo, pr, title } = await body(req)
      if (!pullRequestRepo(pr)) throw new HttpError(400, 'invalid pr: send the address of a pull request or merge request')
      const asked = (await teammates(who)).find((t) => t.id === to)
      if (!asked) throw new HttpError(404, 'no such teammate')
      const ask = [ownerOf(who), to, repoOf(pr, line(repo, 'repo', 300)), pr, line(title, 'title', 200)]
      if (!(await maySee(ask[2], who))) throw new HttpError(403, notYours(ask[2]))
      if (!(await maySee(ask[2], asked))) throw new HttpError(403, `${asked.name} has no access to ${ask[2]} in this team`)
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
      const repos = rows.map((r) => repoOf(r.url, r.repo))
      // An address kept from before it was checked, that is no pull request's, is not passed on.
      const seen = await Promise.all(repos.map((repo) => repo !== null && maySee(repo, who)))
      return rows.flatMap((r, i) => (seen[i] ? [{ ...r, repo: repos[i] }] : [])).map((r) => ({ id: r.id, from: r.from_name, repo: r.repo, pr: r.url, title: r.title, createdAt: r.created_at.toISOString() }))
    },

    'POST /v1/review-asks/done': async (req, _url, who) => {
      const { id } = await body(req)
      await pool.query('delete from review_asks where id = $1 and (to_id = $2 or from_id = $2)', [uid(id), ownerOf(who)])
      return { ok: true }
    }
  }
}
