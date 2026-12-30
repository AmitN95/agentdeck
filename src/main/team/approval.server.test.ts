// @vitest-environment node
// What an approval covers: exactly what the approver saw, and somebody else's yes where the team asks for a second person.
import { describe, expect, it } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { cut, hiddenIn, oneLine, visible } from '../../../server/input.mjs'
import { lesson, newTeam, REPO } from './test/team'

/** Text a reader sees nothing of: variation selectors that spell a sentence, a direction override, tag characters. */
const HIDDEN = '\u{e0101}\u{e0102}\u202e\u{e0041}'

async function scene() {
  const t = newTeam()
  const lee = await t.member('Lee')
  const dana = await t.member('Dana', 'admin')
  const noa = await t.member('Noa', 'admin')
  await t.call('POST', '/v1/settings/review', { reviewBy: 'members', secondPerson: true })
  const one = async (id: string) => (await t.rows('select text, status, author_id, meta from learnings where id = $1', [id]))[0]
  const kinds = async (id: string) => await t.rows('select kind, actor_type as by from decisions where subject = $1 order by created_at, id', [id])
  const decide = (body: object, token: string) => t.call('POST', '/v1/learnings/decide', body, token)
  return { ...t, lee, dana, noa, one, kinds, decide }
}

describe('a second person approves', () => {
  it('also what somebody changed on an approved lesson', async () => {
    const s = await scene()
    const l = lesson()
    await s.call('POST', '/v1/learnings', l, s.lee.token)
    expect((await s.decide({ id: l.id, action: 'approve' }, s.dana.token)).body).toEqual({ ok: true, kind: 'approved' })
    // Lee's new words are not live until somebody else reads them.
    expect((await s.decide({ id: l.id, action: 'approve', text: 'something else' }, s.lee.token)).body).toEqual({ ok: true, kind: 'edited', waiting: true })
    expect(await s.one(l.id)).toMatchObject({ text: 'something else', status: 'suggested', author_id: s.lee.id })
    expect((await s.decide({ id: l.id, action: 'approve' }, s.lee.token)).status).toBe(409)
    expect((await s.decide({ id: l.id, action: 'approve' }, s.dana.token)).body.kind).toBe('approved')
    expect((await s.one(l.id)).status).toBeNull()
  })

  it('also details that changed, and not an approval that changes nothing', async () => {
    const s = await scene()
    const l = lesson()
    await s.call('POST', '/v1/learnings', l, s.lee.token)
    await s.decide({ id: l.id, action: 'approve', meta: { title: 'Setup' } }, s.dana.token)
    expect(await s.one(l.id)).toMatchObject({ status: 'suggested', author_id: s.dana.id })
    await s.decide({ id: l.id, action: 'approve', meta: { title: 'Setup' } }, s.noa.token)
    expect((await s.one(l.id)).status).toBeNull()
  })

  it('is not got round by restoring a lesson, which only the creator does alone', async () => {
    const s = await scene()
    const mine = lesson()
    expect((await s.call('POST', '/v1/learnings', { ...mine, replace: true }, s.dana.token)).body).toEqual({ ok: true, waiting: true })
    expect(await s.one(mine.id)).toMatchObject({ status: 'suggested', author_id: s.dana.id })
    expect((await s.decide({ id: mine.id, action: 'approve' }, s.dana.token)).status).toBe(409)
    await s.decide({ id: mine.id, action: 'approve' }, s.noa.token)
    // As it is approved already: nothing new to look at.
    expect((await s.call('POST', '/v1/learnings', { ...mine, replace: true }, s.dana.token)).body).toEqual({ ok: true })
    expect((await s.one(mine.id)).status).toBeNull()
    const theirs = lesson()
    expect((await s.call('POST', '/v1/learnings', { ...theirs, replace: true })).body).toEqual({ ok: true })
    expect((await s.one(theirs.id)).status).toBeNull()
  })

  it('is not got round by restoring it as waiting or rejected, then approving it', async () => {
    const s = await scene()
    for (const status of ['suggested', 'rejected']) {
      const added = lesson()
      await s.call('POST', '/v1/learnings', { ...added, status, replace: true }, s.dana.token)
      expect((await s.decide({ id: added.id, action: 'approve' }, s.dana.token)).status, status).toBe(409)
      // Over somebody else's, with words of her own.
      const lees = lesson()
      await s.call('POST', '/v1/learnings', lees, s.lee.token)
      await s.call('POST', '/v1/learnings', { ...lees, text: `Dana says ${status}`, status, replace: true }, s.dana.token)
      expect((await s.decide({ id: lees.id, action: 'approve' }, s.dana.token)).status, status).toBe(409)
      expect((await s.decide({ id: lees.id, action: 'approve' }, s.noa.token)).status, status).toBe(200)
    }
    // Put back as it was, it is still Lee's: Dana may approve it.
    const same = lesson()
    await s.call('POST', '/v1/learnings', same, s.lee.token)
    await s.call('POST', '/v1/learnings', { ...same, author: 'Lee', status: 'suggested', replace: true }, s.dana.token)
    expect((await s.decide({ id: same.id, action: 'approve' }, s.dana.token)).status).toBe(200)
  })

  it('approves the text that was read, not one changed since', async () => {
    const s = await scene()
    const l = lesson()
    await s.call('POST', '/v1/learnings', l, s.dana.token)
    await s.decide({ id: l.id, action: 'approve', text: 'something else' }, s.lee.token)
    const late = await s.decide({ id: l.id, action: 'approve', read: l.text }, s.noa.token)
    expect([late.status, late.body.error]).toEqual([409, 'this lesson was changed after you opened it: read it again'])
    expect((await s.one(l.id)).status).toBe('suggested')
    expect((await s.decide({ id: l.id, action: 'approve', read: 'something else' }, s.noa.token)).body.kind).toBe('approved')
  })

  it('approves the details that were read, not ones changed since, also when the text is the same', async () => {
    const s = await scene()
    const l = lesson({ title: 'Setup', topics: ['seed'] })
    await s.call('POST', '/v1/learnings', l, s.dana.token)
    await s.decide({ id: l.id, action: 'approve', meta: { title: 'Seeding' } }, s.lee.token)
    const mine = { id: l.id, action: 'approve', read: l.text, meta: { title: 'Mine' } }
    const late = await s.decide({ ...mine, readDetails: { title: 'Setup', topics: ['seed'] } }, s.noa.token)
    expect([late.status, late.body.error]).toEqual([409, 'this lesson was changed after you opened it: read it again'])
    expect(await s.one(l.id)).toMatchObject({ meta: { title: 'Seeding' } })
    expect((await s.decide({ ...mine, readDetails: { title: 'Seeding' } }, s.noa.token)).status).toBe(200)
    expect(await s.one(l.id)).toMatchObject({ meta: { title: 'Mine' } })
  })

  it('keeps in the history that a person saved it', async () => {
    const s = await scene()
    const l = lesson()
    await s.call('POST', '/v1/learnings', l, s.lee.token)
    const bot = lesson({ status: 'suggested' })
    await s.call('POST', '/v1/learnings', bot, s.lee.token)
    expect(await s.kinds(l.id)).toEqual([{ kind: 'suggested', by: 'person' }])
    expect(await s.kinds(bot.id)).toEqual([{ kind: 'suggested', by: 'agent' }])
  })
})

it('keeps a change of only a lesson’s details in the history', async () => {
  const t = newTeam()
  const l = lesson()
  await t.call('POST', '/v1/learnings', l)
  expect((await t.call('POST', '/v1/learnings/decide', { id: l.id, action: 'approve', meta: { title: 'Setup' } })).body).toEqual({ ok: true, kind: 'edited' })
  // The same again changes nothing.
  expect((await t.call('POST', '/v1/learnings/decide', { id: l.id, action: 'approve', meta: { title: 'Setup' } })).body).toEqual({ ok: true, kind: null })
  expect((await t.rows('select kind from decisions where subject = $1', [l.id])).map((r) => r.kind).sort()).toEqual(['edited', 'saved'])
})

describe('hidden characters', () => {
  it('are taken out of what is shown on a line, and joined emoji and other scripts stay', () => {
    for (const clean of [visible, oneLine]) {
      expect(clean(`run${HIDDEN} it`)).toMatch(/^run +it$/)
      for (const kept of ['👩\u200d💻', '❤\ufe0f', '\u200fשלום', 'می\u200cخواهم']) expect(clean(kept), kept).toBe(kept)
    }
    expect(hiddenIn('fine ❤\ufe0f', 'x')).toBeNull()
    expect(hiddenIn(`one\ntwo${HIDDEN}`, 'x')).toContain('on line 2')
    expect(cut('a👍', 2)).toBe('a')
    expect(cut('a👍', 3)).toBe('a👍')
  })

  it('never reach a lesson’s text, title or topics', async () => {
    const t = newTeam()
    const l = lesson({ text: `run${HIDDEN} setup`, status: 'suggested', title: `Set${HIDDEN}up`, topics: [`dep${HIDDEN}loy`] })
    await t.call('POST', '/v1/learnings', l)
    const [kept] = await t.rows('select text, meta from learnings where id = $1', [l.id])
    expect(kept.text).toBe('run setup')
    expect(kept.meta).toMatchObject({ title: 'Set up', topics: ['dep loy'] })
    // One stored before they were taken out is cleaned when an agent reads it.
    await t.pool.query('update learnings set text = $2, status = null where id = $1', [l.id, `old${HIDDEN} text`])
    expect((await t.tool('team_lessons', { repo: REPO })).data.lessons[0].text).toBe('old text')
  })

  it('refuse a skill, a tool and initial context, when sent and when approved', async () => {
    const t = newTeam()
    const lee = await t.member('Lee')
    const skill = (text: string) => ({ name: 'deploy', description: 'How we deploy', files: [{ path: 'SKILL.md', content: text }] })
    const tool = (text: string) => ({ repoKey: REPO, repoName: 'shop', type: 'command', name: 'ship', description: 'Ships', content: text })
    const context = (text: string) => ({ scope: 'team', mode: 'append', prompt: text, files: [] })
    for (const [path, make, table, column] of [['skills', skill, 'skills', 'files'], ['tools', tool, 'team_tools', 'content'], ['context', context, 'initial_context', 'prompt']] as const) {
      const made = await t.call('POST', `/v1/${path}`, make('Do it'), lee.token)
      expect(made.status, JSON.stringify(made.body)).toBe(200)
      const refused = await t.call('POST', `/v1/${path}`, make(`Do it${HIDDEN}`), lee.token)
      expect(refused.status, path).toBe(400)
      expect(refused.body.error, path).toContain('hidden character')
      // One that was waiting since before they were refused.
      await t.pool.query(`update ${table} set ${column} = $2 where id = $1`, [made.body.id, column === 'files' ? JSON.stringify([{ path: 'SKILL.md', content: `Do it${HIDDEN}` }]) : `Do it${HIDDEN}`])
      expect((await t.call('POST', `/v1/${path}/decide`, { id: made.body.id, approve: true })).status, path).toBe(400)
      expect((await t.rows(`select status from ${table}`))[0].status, path).toBe('proposed')
    }
    // The line under a skill's name is kept as people read it.
    await t.call('POST', '/v1/skills', { ...skill('Do it'), description: `Deploy${HIDDEN}` }, lee.token)
    expect(await t.rows('select description from skills order by description')).toEqual([{ description: 'Deploy' }, { description: 'How we deploy' }])
  })
})
