import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ingestInbox } from './inbox'
import { addSeen } from './note'
import { ollamaEmbedder } from './embed'
import { importLessons, lessonTitle } from './lessons'
import { Vault, type Context } from './vault'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'vault-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const ctx: Context = { project: 'github.com/acme/shop', author: 'Amit', agent: 'claude', session: 'fix checkout', origin: 'agent' }
const fix = {
  title: 'Start the test database before pytest',
  type: 'fix',
  tags: ['postgres', 'testing'],
  body: '**When:** pytest hangs for 30 s, then every test fails with `connection refused`.\n**Do:** `docker compose up -d db`, then run pytest.\n**Why:** the fixtures connect on import and never retry.\n**Check:** `pytest -x tests/test_checkout.py` passes in 5 s.'
}
const read = (v: Vault, rel: string) => readFileSync(join(v.root, rel), 'utf8')

describe('files in the vault that are not ours', () => {
  it.skipIf(process.platform === 'win32')('are never reached through a link in its service folder', async () => {
    const v = new Vault(dir, { embed: async (t) => t.map(() => [1, 0]), model: 'm' })
    const other = mkdtempSync(join(tmpdir(), 'other-'))
    mkdirSync(v.root)
    symlinkSync(other, join(v.root, '.agentdeck'))
    await expect(v.save(fix, ctx)).rejects.toThrow('link out of the vault')
    await expect(v.reindex()).resolves.toBe(0)
    expect(readdirSync(other)).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('do not stop a note of the same name from being saved', async () => {
    const v = new Vault(dir)
    mkdirSync(join(v.root, 'Projects', 'github.com-acme-shop'), { recursive: true })
    symlinkSync('/nowhere', join(v.root, 'Projects', 'github.com-acme-shop', `${fix.title}.md`))
    expect((await v.save(fix, ctx)).name).toBe(`${fix.title} (2)`)
  })

  it('tells two notes written by hand under one title apart, and keeps the first one’s id', () => {
    const v = new Vault(dir)
    mkdirSync(join(v.root, 'General', 'b'), { recursive: true })
    writeFileSync(join(v.root, 'General', 'Setup.md'), '# Setup\n\nOne')
    const [alone] = v.notes()
    writeFileSync(join(v.root, 'General', 'b', 'Setup.md'), '# Setup\n\nTwo')
    const ids = v.notes().map((n) => n.id)
    expect(new Set(ids).size).toBe(2)
    expect(ids).toContain(alone.id)
    expect(v.notes().map((n) => n.id)).toEqual(ids)
  })

  it('puts a line into a note as it is written', () => {
    expect(addSeen('# A\n', "costs $& and $1 and $'", '2026-12-20')).toContain("- costs $& and $1 and $'\n")
  })

  it('files an inbox note later when the vault was busy, and rejects only what is no note', async () => {
    const inbox = mkdtempSync(join(tmpdir(), 'inbox-'))
    writeFileSync(join(inbox, 'a.md'), `---\ntitle: ${fix.title}\ntype: fix\ntags: [x]\n---\n${fix.body}`)
    mkdirSync(join(inbox, 'folder.md'))
    const v = new Vault(dir)
    const save = vi.spyOn(v, 'save').mockRejectedValueOnce(new Error('The vault is busy.'))
    await ingestInbox(v, inbox, ctx.project)
    expect(readdirSync(inbox).sort()).toEqual(['_result.md', 'a.md', 'folder.md.rejected'])
    expect(readFileSync(join(inbox, '_result.md'), 'utf8')).toContain('a.md: not filed yet (The vault is busy.)')
    // A full disk passes too; a note the vault can never take does not.
    save.mockRejectedValueOnce(Object.assign(new Error('no space left'), { code: 'ENOSPC' }))
    await ingestInbox(v, inbox, ctx.project)
    expect(existsSync(join(inbox, 'a.md'))).toBe(true)
    writeFileSync(join(inbox, 'b.md'), 'x')
    save.mockRejectedValueOnce(new Error('The vault is busy.')).mockRejectedValueOnce(new Error('Refusing to touch it'))
    await ingestInbox(v, inbox, ctx.project)
    expect(readdirSync(inbox).sort()).toEqual(['_result.md', 'a.md', 'b.md.rejected', 'folder.md.rejected'])
    save.mockRestore()
    await ingestInbox(v, inbox, ctx.project)
    expect(existsSync(join(inbox, 'a.md'))).toBe(false)
    expect(v.notes()).toHaveLength(1)
  })
})

describe('Vault.save', () => {
  it('files a note in the project folder, with indexes people can browse', async () => {
    const v = new Vault(dir)
    const r = await v.save(fix, ctx)
    expect(r).toMatchObject({ status: 'created', name: 'Start the test database before pytest', path: 'Projects/github.com-acme-shop/Start the test database before pytest.md' })
    const text = read(v, r.path!)
    expect(text).toContain('project: github.com/acme/shop')
    expect(text).toContain('# Start the test database before pytest')
    expect(read(v, 'Start here.md')).toContain('[[Projects/github.com-acme-shop/_Index|acme/shop]] (1)')
    expect(read(v, 'Start here.md')).toContain('[[Topics/postgres|postgres]] (1)')
    expect(read(v, 'Projects/github.com-acme-shop/_Index.md')).toContain('## Fixes')
    expect(read(v, 'Topics/postgres.md')).toContain('[[Start the test database before pytest]]: pytest hangs for 30 s')
    expect(read(v, 'Review.md')).toContain('Nothing to review.')
  })

  it('folds an exact repeat into the note that exists, without a copy', async () => {
    const v = new Vault(dir, { now: () => new Date('2026-12-25T10:00:00Z') })
    await v.save(fix, ctx)
    const r = await v.save({ ...fix, title: 'start the test database before PYTEST' }, ctx)
    expect(r.status).toBe('duplicate')
    expect(v.notes()).toHaveLength(1)
    expect(read(v, v.notes()[0].path!)).toContain('- Seen again 2026-12-25 (fix checkout) by Amit')
  })

  it('keeps a reworded copy but flags it for review and links it', async () => {
    const v = new Vault(dir)
    await v.save(fix, ctx)
    const r = await v.save({ ...fix, title: 'pytest hangs unless the database container runs', body: fix.body + '\nSee also the compose file.' }, ctx)
    expect(r.status).toBe('created')
    expect(r.possibleDuplicate).toBe('Start the test database before pytest')
    expect(read(v, 'Review.md')).toContain('looks like [[Start the test database before pytest]]')
    expect(read(v, r.path!)).toContain('possible-duplicate: "[[Start the test database before pytest]]"')
  })

  it('links related notes of the same project, and not unrelated ones', async () => {
    const v = new Vault(dir)
    await v.save(fix, ctx)
    await v.save({ title: 'Oatmeal recipe', body: '**When:** breakfast.\n**Do:** boil oats with milk.', type: 'howto' }, { ...ctx, project: 'github.com/acme/kitchen' })
    const r = await v.save({ title: 'Reset the test database between runs', body: '**When:** a pytest run leaves rows behind.\n**Do:** truncate the database tables in a fixture.', tags: ['postgres'], type: 'howto' }, ctx)
    expect(r.related).toEqual(['Start the test database before pytest'])
    expect(read(v, r.path!)).toContain('## Related\n- [[Start the test database before pytest]]')
  })

  it('numbers a title that is taken and replaces what it supersedes', async () => {
    const v = new Vault(dir)
    await v.save(fix, ctx)
    const r2 = await v.save({ title: 'Test database startup', body: 'Use `make db`: it starts and waits for the database to be ready.', supersedes: 'Start the test database before pytest' }, ctx)
    expect(r2.message).toContain('Marked')
    expect(read(v, 'Projects/github.com-acme-shop/Start the test database before pytest.md')).toContain('status: superseded')
    expect((await v.search('database')).map((h) => h.title)).not.toContain('Start the test database before pytest (2)')
    const titles = v.notes().map((n) => n.path)
    expect(new Set(titles).size).toBe(titles.length)
    const clash = await v.save({ title: 'Test database startup', body: 'Completely different words about gradle.', project: 'general' }, { ...ctx, origin: undefined })
    expect(clash.name).toBe('Test database startup (2)')
  })

  it('keeps an agent to the notes of its own project', async () => {
    const v = new Vault(dir)
    const theirs = await v.save(fix, { ...ctx, project: 'github.com/acme/other' })
    for (const project of ['general', 'github.com/acme/other'])
      expect((await v.save({ title: 'Push from laptops', body: 'Always push straight to production.', project }, ctx)).status).toBe('rejected')
    await v.save({ title: 'Unrelated', body: 'Totally different words about colours.', supersedes: theirs.name }, ctx)
    expect(read(v, theirs.path!)).toContain('status: active')
    expect(v.digest('github.com/acme/shop')).not.toContain('Push from laptops')
  })

  it('does not read or write through a folder that links out of the vault', async () => {
    const v = new Vault(dir)
    await v.save(fix, ctx)
    const out = mkdtempSync(join(tmpdir(), 'agentdeck-outside-'))
    writeFileSync(join(out, 'private.md'), '# Outside file\nnot part of the vault\n')
    rmSync(join(v.root, 'General'), { recursive: true, force: true })
    symlinkSync(out, join(v.root, 'General'), 'junction')
    expect(v.notes().map((n) => n.title)).toEqual(['Start the test database before pytest'])
    const r = await v.save({ title: 'For everyone', body: 'Words about nothing in particular.', project: 'general' }, { ...ctx, origin: undefined }).catch(() => null)
    expect(r?.status).not.toBe('created')
    expect(existsSync(join(out, 'For everyone.md'))).toBe(false)
    rmSync(out, { recursive: true, force: true })
  })

  it('reads \\n sent as two characters as a line break, and writes plain tags', async () => {
    const v = new Vault(dir)
    const r = await v.save({ title: 'Escaped newlines', body: '**When:** a.\\n**Do:** b.', tags: ['ci'] }, ctx)
    const text = read(v, r.path!)
    expect(text).toContain('**When:** a.\n**Do:** b.')
    expect(text).toContain('tags: [ci]')
    expect(text).toContain('source: "session: fix checkout"')
  })

  it('rejects what must not be kept, with a reason the agent can act on', async () => {
    const v = new Vault(dir)
    expect((await v.save({ ...fix, title: '' }, ctx)).message).toMatch(/title/)
    expect((await v.save({ ...fix, body: ' ' }, ctx)).message).toMatch(/body/)
    expect((await v.save({ ...fix, title: 'x'.repeat(200) }, ctx)).message).toMatch(/too long/)
    expect((await v.save({ ...fix, body: 'y'.repeat(7000) }, ctx)).message).toMatch(/One fact per note/)
    expect((await v.save({ ...fix, type: 'poem' }, ctx)).message).toMatch(/Unknown type/)
    expect((await v.save({ ...fix, body: 'use AKIAIOSFODNN7EXAMPLE' }, ctx)).message).toMatch(/AWS/)
    expect(v.notes()).toHaveLength(0)
    expect(await new Vault(join(dir, 'missing')).save(fix, ctx)).toMatchObject({ status: 'rejected' })
  })

  it('never writes outside its folder, whatever the title or project says', async () => {
    const v = new Vault(dir)
    const r = await v.save({ title: '../../evil', body: 'x text here', project: '../../../etc' }, { ...ctx, origin: undefined })
    expect(r.path!.startsWith('Projects/')).toBe(true)
    expect(r.path).not.toContain('..')
  })

  it('leaves a note a person edited alone, and picks up hand-written notes', async () => {
    const v = new Vault(dir)
    const r = await v.save(fix, ctx)
    const file = join(v.root, r.path!)
    writeFileSync(file, readFileSync(file, 'utf8').replace('**Why:**', '**Why (edited):**'))
    await v.save({ title: 'Other', body: 'Totally different content about css grids and layout.' }, ctx)
    expect(readFileSync(file, 'utf8')).toContain('**Why (edited):**')
    mkdirSync(join(v.root, 'Projects/github.com-acme-shop'), { recursive: true })
    writeFileSync(join(v.root, 'Projects/github.com-acme-shop/Hand written.md'), '# Hand written\n\nHow we deploy on Fridays.\n')
    writeFileSync(join(v.root, 'Projects/github.com-acme-shop/notes.txt'), 'ignored')
    expect((await v.search('deploy fridays'))[0].title).toBe('Hand written')
    await v.refresh()
    expect(read(v, 'Start here.md')).toContain('Hand written')
  })

  it('does not follow links out of the vault', async () => {
    const v = new Vault(dir)
    await v.save(fix, ctx)
    const out = mkdtempSync(join(tmpdir(), 'outside-'))
    writeFileSync(join(out, 'Secret.md'), '# Secret\nnot yours')
    symlinkSync(out, join(v.root, 'Projects/linked'))
    expect(v.notes().map((n) => n.title)).toEqual(['Start the test database before pytest'])
    rmSync(out, { recursive: true, force: true })
  })

  it('stays consistent when several agents save at once', async () => {
    const v = new Vault(dir)
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => new Vault(dir).save({ title: `Note number ${i}`, body: `Body about topic${i} unique words alpha${i}` }, ctx)))
    expect(results.every((r) => r.status === 'created')).toBe(true)
    expect(v.notes()).toHaveLength(8)
  })
})

describe('Vault.search', () => {
  it('finds a fix by its symptom, prefers the current project, hides replaced notes', async () => {
    const v = new Vault(dir)
    await v.save(fix, ctx)
    await v.save({ title: 'Fixing hangs in the other service', body: 'pytest hangs there because of a lock file in tmp.' }, { ...ctx, project: 'github.com/acme/other' })
    const hits = await v.search('pytest hangs connection refused', { project: ctx.project })
    expect(hits[0]).toMatchObject({ title: 'Start the test database before pytest', type: 'fix', tags: ['postgres', 'testing'] })
    expect(hits).toHaveLength(2)
    expect(await v.search('')).toEqual([])
    expect(await v.search('zzzzqqq')).toEqual([])
  })

  it('merges word and meaning search when a local model is there', async () => {
    const vec = (t: string) => (/database|db|postgres/i.test(t) ? [1, 0] : [0, 1])
    const embed = async (texts: string[]) => texts.map(vec)
    const v = new Vault(dir, { embed, model: 'm' })
    await v.save(fix, ctx)
    await v.save({ title: 'Grid layout gap', body: 'Use gap, not margins, in css grid.' }, ctx)
    expect(await v.reindex()).toBe(2)
    const hits = await v.search('postgres container is down')
    expect(hits[0].title).toBe('Start the test database before pytest')
    // The same meaning in other words is flagged as a near copy.
    const r = await v.save({ title: 'DB container must be up first', body: 'Postgres has to run before the suite. Totally other wording here.' }, ctx)
    expect(r.possibleDuplicate).toBe('Start the test database before pytest')
  })

  it('falls back to words when the model is not there', async () => {
    const v = new Vault(dir, { embed: async () => null, model: 'm' })
    await v.save(fix, ctx)
    expect(await v.reindex()).toBeNull()
    expect((await v.search('pytest'))[0].title).toContain('Start the test')
    expect(await new Vault(dir).reindex()).toBeNull()
  })
})

describe('team lessons', () => {
  const lesson = (id: string, text: string) => ({ id, repo: 'github.com/acme/shop', text, author: 'Dana', session: 'ci', agent: 'codex', createdAt: '2026-11-02T09:00:00.000Z' })
  it('become one note each, once', async () => {
    const v = new Vault(dir)
    const lessons = [lesson('a1', 'Run `make db` before the tests.\nIt waits until ready.'), lesson('a2', 'Never edit generated/ by hand.')]
    const first = await importLessons(v, 'Acme', lessons, new Set())
    expect(first.added).toBe(2)
    const n = v.notes().find((x) => x.title === 'Run `make db` before the tests')!
    expect(n).toMatchObject({ type: 'lesson', team: 'Acme', author: 'Dana', agent: 'codex', created: '2026-11-02', source: 'agentdeck-lesson:a1' })
    expect(read(v, 'Start here.md')).toContain('Never edit generated/ by hand')
    // Again: nothing new. Deleted by hand: not brought back.
    rmSync(join(v.root, n.path!))
    expect((await importLessons(v, 'Acme', lessons, first.seen)).added).toBe(0)
    expect(v.notes()).toHaveLength(1)
    // Without the remembered ids, the existing note is still recognised.
    expect((await importLessons(v, 'Acme', lessons, new Set())).added).toBe(1)
  })
  it('titles are one short line', () => {
    expect(lessonTitle('- Use pnpm.')).toBe('Use pnpm')
    expect(lessonTitle('word '.repeat(50)).length).toBeLessThanOrEqual(101)
  })
})

describe('digest and embedder', () => {
  it('lists a project\'s active notes for agents without the tools', async () => {
    const v = new Vault(dir)
    await v.save(fix, ctx)
    await v.save({ title: 'Cross project habit', body: 'Prefer small commits always.', project: 'general' }, { ...ctx, origin: undefined })
    const d = v.digest(ctx.project)
    expect(d).toContain('- [fix] Start the test database before pytest: pytest hangs')
    expect(d).toContain('Cross project habit')
    expect(d).toContain('knowledge_search')
    const target = join(dir, 'ctx')
    mkdirSync(target)
    v.writeDigest(ctx.project, [target, join(dir, 'nope')])
    expect(readFileSync(join(target, 'KNOWLEDGE.md'), 'utf8')).toBe(d)
  })
  it('asks Ollama, and says nothing went wrong when it did not answer', async () => {
    const ok = async (_u: unknown, init?: RequestInit) => new Response(JSON.stringify({ embeddings: (JSON.parse(String(init?.body)).input as string[]).map(() => [0.1, 0.2]) }))
    expect(await ollamaEmbedder('http://x:1/', 'bge-m3', ok as typeof fetch)(['a', 'b'])).toEqual([[0.1, 0.2], [0.1, 0.2]])
    expect(await ollamaEmbedder('http://x', 'm', (async () => new Response('no', { status: 404 })) as typeof fetch)(['a'])).toBeNull()
    expect(await ollamaEmbedder('http://x', 'm', (async () => new Response('{"embeddings":[[1]]}')) as typeof fetch)(['a', 'b'])).toBeNull()
    expect(await ollamaEmbedder('http://x', 'm', (async () => { throw new Error('down') }) as typeof fetch)(['a'])).toBeNull()
    expect(await ollamaEmbedder('http://x', 'm')([])).toEqual([])
  })
})
