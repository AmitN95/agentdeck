// AgentDeck team server: shared learnings and live session presence for a team, on Node and Postgres.
// Env: DATABASE_URL, TEAM_TOKEN (admin token(s), comma-separated), TEAM_NAME (shown in the app), PORT (default 8787), DATABASE_SSL, DATABASE_CA, DATABASE_POOL,
// HISTORY_DAYS (delete activity history older than this; unset keeps it all),
// MAX_LESSONS_PER_MINUTE, MAX_LESSONS_PER_DAY and MAX_SUGGESTIONS_WAITING (the most an admin can set those limits to).
// TRUSTED_PROXIES (how many proxies in front add to X-Forwarded-For; 0 when the server is reached directly),
// What it does is in core.mjs; this file only gives it a database, a port and its settings.
import { ssoSettings } from './sso.mjs'
import { lifetimes } from './sessions.mjs'
import { readFileSync } from 'node:fs'
import { teamsServer } from './teams.mjs'
import { boardPages, listen } from './http.mjs'
import { postgres } from './postgres.mjs'
import { sendDigest, slackSettings } from './slack.mjs'

const { DATABASE_URL, TEAM_TOKEN, PORT = '8787' } = process.env
if (!DATABASE_URL || !TEAM_TOKEN) {
  console.error('DATABASE_URL and TEAM_TOKEN are required')
  process.exit(1)
}
const adminTokens = TEAM_TOKEN.split(',').map((t) => t.trim()).filter((t) => Buffer.byteLength(t) >= 16)
if (!adminTokens.length) {
  console.error('TEAM_TOKEN must be at least 16 characters')
  process.exit(1)
}

const pool = await postgres({ url: DATABASE_URL, max: Number(process.env.DATABASE_POOL ?? 10), ssl: process.env.DATABASE_SSL, ca: process.env.DATABASE_CA })
const slack = slackSettings(process.env)
const oidc = ssoSettings(process.env)
const team = teamsServer({
  pool,
  // Each further team keeps its own schema, with a few connections of its own.
  open: (name, { fresh }) => postgres({ url: DATABASE_URL, max: 2, ssl: process.env.DATABASE_SSL, ca: process.env.DATABASE_CA, fresh, schema: `team_${name.replaceAll('-', '_')}` }),
  adminTokens,
  oidc,
  life: lifetimes(process.env),
  teamName: process.env.TEAM_NAME,
  publicUrl: process.env.PUBLIC_URL,
  kind: process.env.AGENTDECK_KIND,
  version: JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version,
  webhookUrl: process.env.WEBHOOK_URL,
  webhookSecret: process.env.WEBHOOK_SECRET,
  historyDays: process.env.HISTORY_DAYS,
  lessonMaximums: { lessonsPerMinute: process.env.MAX_LESSONS_PER_MINUTE, lessonsPerDay: process.env.MAX_LESSONS_PER_DAY, suggestionsWaiting: process.env.MAX_SUGGESTIONS_WAITING },
  oauthRedirects: (process.env.OAUTH_REDIRECTS ?? '').split(',').map((u) => u.trim()).filter(Boolean),
  pages: boardPages()
})
// At the start too: a host that stops idle servers may never reach the first hour.
const cleanUp = () => void team.cleanUp().catch((e) => console.error('clean-up:', e.message))
cleanUp()
setInterval(cleanUp, 3_600_000)
if (slack) {
  // Only the reason is logged: the address is a secret.
  const digest = () => void sendDigest({ pool, ...slack, teamName: process.env.TEAM_NAME }).catch((e) => console.error('slack digest:', e.message.replaceAll(slack.url, '')))
  digest()
  setInterval(digest, 600_000)
}
listen(team, Number(PORT), () => console.log(`AgentDeck team server on :${PORT}`), { proxies: Number(process.env.TRUSTED_PROXIES) || 0 })
