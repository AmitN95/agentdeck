import { describe, expect, it } from 'vitest'

// The team server's own rules (plain JavaScript, run by Node in the server image).
type Repos = {
  normalizeRule: (s: string) => string | null
  accepts: (rules: string[], key: string) => boolean
  covers: (rules: string[], key: string) => boolean
  both: (team: string[], own: string[]) => string[]
  ruleSql: (rules: string[]) => { exact: string[]; owners: string[] }
  inRules: (rules: string[], params: unknown[]) => string
}
const load = async (): Promise<Repos> => (await import('../../../server/repos.mjs' as string)) as Repos

describe("the team server's repository rules", () => {
  it('reads a repository or an owner from what an admin types', async () => {
    const { normalizeRule } = await load()
    expect(normalizeRule('git@github.com:Acme/Shop.git')).toBe('github.com/acme/shop')
    expect(normalizeRule('https://github.com/acme/shop')).toBe('github.com/acme/shop')
    expect(normalizeRule('github.com/acme/*')).toBe('github.com/acme/*')
    expect(normalizeRule('https://gitlab.com/acme/*')).toBe('gitlab.com/acme/*')
    for (const bad of ['', 'github.com', 'github.com/acme', '*', 'github.com/*', 'github.com/acme/shop/*/x', 'a b/c/d', '../../x/y'])
      expect(normalizeRule(bad)).toBeNull()
  })

  it('matches like the app', async () => {
    const { accepts } = await load()
    expect(accepts([], 'github.com/x/y')).toBe(true)
    expect(accepts(['github.com/acme/*'], 'git@github.com:acme/api.git')).toBe(true)
    expect(accepts(['github.com/acme/*'], 'github.com/acme-labs/api')).toBe(false)
    expect(accepts(['github.com/acme/shop'], 'github.com/acme/shop2')).toBe(false)
  })

  it('keeps what a team’s rules and a person’s own both cover', async () => {
    const { both, covers } = await load()
    const shop = 'github.com/acme/shop'
    // The team's list says "any" when it is empty; a person's own says "none".
    expect(both([], [shop])).toEqual([shop])
    expect(both([shop], [])).toEqual([])
    expect([covers([], shop), covers([shop], shop)]).toEqual([false, true])
    // The narrower of the two, whichever side it is on, and each one once.
    expect(both(['github.com/acme/*'], [shop, 'github.com/other/site'])).toEqual([shop])
    expect(both([shop, 'github.com/other/site'], ['github.com/acme/*'])).toEqual([shop])
    expect(both(['github.com/acme/*', shop], ['github.com/acme/*', shop])).toEqual(['github.com/acme/*', shop])
    // An owner inside a group of owners, and names that only start the same.
    expect(both(['gitlab.com/acme/*'], ['gitlab.com/acme/web/*'])).toEqual(['gitlab.com/acme/web/*'])
    expect(both(['github.com/acme/*'], ['github.com/acme-labs/*', 'github.com/acme-labs/api'])).toEqual([])
  })

  it('turns owner rules into prefixes, so _ and % in a name match only themselves', async () => {
    const { ruleSql } = await load()
    expect(ruleSql(['github.com/acme/shop', 'github.com/my_org/*'])).toEqual({ exact: ['github.com/acme/shop'], owners: ['github.com/my_org/'] })
  })

  it('adds its values after the ones a query already has', async () => {
    const { inRules } = await load()
    const params: unknown[] = ['since', 100]
    const sql = inRules(['github.com/acme/shop', 'github.com/my_org/*'], params)
    expect(params).toEqual(['since', 100, ['github.com/acme/shop'], ['github.com/my_org/']])
    expect(sql).toContain('repo = any($3)')
    expect(sql).toContain('unnest($4::text[])')
  })
})
