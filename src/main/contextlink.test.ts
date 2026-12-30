import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contextFolder, contextSlug, linkContext, tracksContext } from './contextlink'

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'adk-link-')))
const setup = () => {
  const root = join(temp(), 'context')
  const tree = temp()
  return { root, tree, dir: contextFolder(root, 'acme', 'h/o/r'), link: join(tree, '.agentdeck') }
}

describe('a repository’s context folder', () => {
  it('is another one for keys that differ only in punctuation', () => {
    expect(contextSlug('github.com/acme/my-app')).not.toBe(contextSlug('github.com/acme-my/app'))
    expect(contextSlug('github.com/acme/shop')).toMatch(/^github-com-acme-shop-[0-9a-f]{8}$/)
  })

  it('takes over the folder an older version made', () => {
    const root = temp()
    mkdirSync(join(root, 't', 'h-o-r'), { recursive: true })
    writeFileSync(join(root, 't', 'h-o-r', 'note.md'), 'mine')
    expect(readFileSync(join(contextFolder(root, 't', 'h/o/r'), 'note.md'), 'utf8')).toBe('mine')
    expect(existsSync(join(root, 't', 'h-o-r'))).toBe(false)
  })

  it('leaves a folder two projects shared to the one it was last written for', () => {
    const root = temp()
    const old = join(root, 't', 'h-o-r')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'LEARNINGS.md'), '<!-- x -->\n# Learnings for h/o/r\n')
    expect(existsSync(join(contextFolder(root, 't', 'h/o-r'), 'LEARNINGS.md'))).toBe(false)
    expect(existsSync(old)).toBe(true)
    expect(existsSync(join(contextFolder(root, 't', 'h/o/r'), 'LEARNINGS.md'))).toBe(true)
    expect(existsSync(old)).toBe(false)
  })
})

describe('the link in a worktree', () => {
  it('is made, kept, and made again when it is gone', () => {
    const { root, tree, dir, link } = setup()
    expect(linkContext(tree, dir, root)).toBe(true)
    expect(realpathSync(link)).toBe(dir)
    expect(linkContext(tree, dir, root)).toBe(true)
    rmSync(link)
    expect(linkContext(tree, dir, root)).toBe(true)
    expect(linkContext(join(tree, 'gone'), dir, root)).toBe(false)
  })

  it('follows the session to another team, and a folder that was renamed', () => {
    const { root, tree, dir, link } = setup()
    linkContext(tree, dir, root)
    const other = contextFolder(root, 'personal', 'h/o/r')
    expect(linkContext(tree, other, root)).toBe(true)
    expect(realpathSync(link)).toBe(other)
    rmSync(other, { recursive: true })
    expect(linkContext(tree, dir, root)).toBe(true)
    expect(realpathSync(link)).toBe(dir)
  })

  it('leaves what the branch put there alone and says it is not ours', () => {
    const { root, tree, dir, link } = setup()
    const elsewhere = temp()
    symlinkSync(elsewhere, link, 'junction')
    expect(linkContext(tree, dir, root)).toBe(false)
    expect(realpathSync(link)).toBe(elsewhere)
    rmSync(link)
    symlinkSync(join(elsewhere, 'nowhere'), link, 'junction')
    expect(linkContext(tree, dir, root)).toBe(false)
    rmSync(link)
    mkdirSync(link)
    expect(linkContext(tree, dir, root)).toBe(false)
    expect(lstatSync(link).isDirectory()).toBe(true)
  })

  it('is refused for a branch that has its own', async () => {
    const repo = temp()
    const sh = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo })
    sh('init', '-q', '-b', 'main')
    sh('commit', '-q', '--allow-empty', '-m', 'one')
    expect(await tracksContext(repo, 'main')).toBe(false)
    mkdirSync(join(repo, '.agentdeck'))
    writeFileSync(join(repo, '.agentdeck', 'LEARNINGS.md'), 'x')
    sh('add', '-A')
    sh('commit', '-qm', 'two')
    expect(await tracksContext(repo, 'main')).toBe(true)
  })
})

it('a branch that does not exist has nothing of its own at .agentdeck', async () => {
  const repo = temp()
  execFileSync('git', ['init', '-q', repo])
  expect(await tracksContext(repo, 'no-such-branch')).toBe(false)
})
