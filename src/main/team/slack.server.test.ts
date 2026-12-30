import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: the server is plain JavaScript
import { digestText, sendDigest, slackSettings } from '../../../server/slack.mjs'

const quiet = { teamName: 'Acme', events: [], waiting: [], lessons: 0 }
const busy = {
  teamName: 'Acme <!channel>',
  events: [
    { type: 'session.started', repo: 'r', tickets: ['ENG-1'] },
    { type: 'pr.updated', repo: 'r', tickets: ['ENG-1'], pr: { number: 4, state: 'open' } },
    { type: 'pr.updated', repo: 'r', tickets: ['ENG-2'], pr: { number: 4, state: 'merged' } }
  ],
  waiting: [
    { user: 'Dana', tickets: ['ENG-2'], reason: 'approval' },
    { user: 'Omer', tickets: [], reason: null }
  ],
  lessons: 2
}

/** A pool that keeps the sent-today marker as Postgres would. */
function pool(data = busy) {
  let day = ''
  return {
    query: vi.fn(async (sql: string, args: string[] = []) => {
      if (sql.startsWith('insert into team_settings')) return { rows: day < args[0] ? ((day = args[0]), [{ key: 'k' }]) : [] }
      if (sql.startsWith('delete from team_settings')) return ((day = ''), { rows: [] })
      if (sql.includes('from work_events')) return { rows: data.events }
      if (sql.includes('from presence')) return { rows: data.waiting.map((w) => ({ ...w, user_name: w.user })) }
      return { rows: [{ n: data.lessons }] }
    })
  }
}
const now = new Date('2026-05-04T07:00:00Z')
const ok = () => vi.fn(async (_url: string, _init: { body: string }) => new Response('ok'))

describe('Slack digest', () => {
  it('says what moved and who is waited for, without pings, and counts each pull request once', () => {
    const text = digestText(busy)
    expect(text).toContain('Acme &lt;!channel&gt;')
    expect(text).toContain('Worked on 2 tickets: ENG-1, ENG-2')
    expect(text).toContain('Pull requests: 1 merged')
    expect(text).not.toContain('open')
    expect(text).toContain('Waiting for a person now: 2 sessions')
    expect(text).toContain('ENG-2 (Dana) needs approval')
    expect(text).not.toContain('Omer')
    expect(text).toContain('2 suggested lessons')
    expect(digestText(quiet)).toBeNull()
  })

  it('posts once a day, after the hour', async () => {
    const db = pool()
    const send = ok()
    const run = (at: string) => sendDigest({ pool: db, url: 'https://hooks.test/x', hour: 6, now: new Date(at), send })
    expect(await run('2026-05-04T05:59:00Z')).toBe(false)
    expect(await run('2026-05-04T06:00:00Z')).toBe(true)
    expect(await run('2026-05-04T23:00:00Z')).toBe(false)
    expect(await run('2026-05-05T06:10:00Z')).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
    expect(JSON.parse(send.mock.calls[0][1].body).text).toContain('ENG-1')
  })

  it('tries again after Slack refuses, and stays silent on a quiet day', async () => {
    const db = pool()
    const refused = vi.fn(async () => new Response('no', { status: 500 }))
    await expect(sendDigest({ pool: db, url: 'https://hooks.test/x', now, send: refused })).rejects.toThrow('Slack answered 500')
    expect(await sendDigest({ pool: db, url: 'https://hooks.test/x', now, send: ok() })).toBe(true)
    const send = ok()
    expect(await sendDigest({ pool: pool(quiet as never), url: 'https://hooks.test/x', now, send })).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('is off unless a Slack address is set, and refuses a wrong one', () => {
    expect(slackSettings({})).toBeNull()
    expect(slackSettings({ SLACK_WEBHOOK_URL: 'https://hooks.slack.com/x', SLACK_DIGEST_HOUR: '0' })).toEqual({ url: 'https://hooks.slack.com/x', hour: 0 })
    expect(() => slackSettings({ SLACK_WEBHOOK_URL: 'http://x' })).toThrow('https://')
    expect(() => slackSettings({ SLACK_WEBHOOK_URL: 'https://x', SLACK_DIGEST_HOUR: '24' })).toThrow('0 to 23')
  })
})

it('reads the newest events of a day with more than it can take, oldest first', async () => {
  const store = d1(openD1())
  for (const [type, ticket] of [['session.started', 'ENG-1'], ['pr.updated', 'ENG-2'], ['pr.updated', 'ENG-2']])
    await store.query('insert into work_events (type, repo, user_name, session, agent, tickets) values ($1, $2, $3, $4, $5, $6)', [type, 'r', 'u', 's', 'claude', [ticket]])
  await store.query('update work_events set pr = $1 where seq = 2', [JSON.stringify({ number: 4, state: 'open' })])
  await store.query('update work_events set pr = $1 where seq = 3', [JSON.stringify({ number: 4, state: 'merged' })])
  // Two at a time stand in for the five thousand.
  const two = { ...store, query: (sql: string, args: unknown[]) => store.query(sql.replace('limit 5000', 'limit 2'), args) }
  const send = ok()
  await sendDigest({ pool: two, url: 'https://hooks.test/x', hour: 0, now: new Date(), send })
  const { text } = JSON.parse(send.mock.calls[0][1].body)
  expect(text).toContain('1 merged')
  expect(text).toContain('Worked on 1 ticket')
})
