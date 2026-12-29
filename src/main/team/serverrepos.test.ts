// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error: the server is plain JavaScript
import { d1 } from '../../../server/d1.mjs'
// @ts-expect-error: a test helper in plain JavaScript
import { openD1 } from '../../../scripts/team-test/d1.mjs'

// The team server's own rules (plain JavaScript, run by Node in the server image).
type Repos = {
  normalizeRule: (s: string) => string | null
  accepts: (rules: string[], key: string) => boolean
  covers: (rules: string[], key: string) => boolean
  both: (team: string[], own: string[]) => string[]
  ruleValues: (rules: string[] | null) => [every: boolean, exact: string[], owners: string[]]
  inRules: (n: number) => string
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
    const { ruleValues } = await load()
    expect(ruleValues(['github.com/acme/shop', 'github.com/my_org/*'])).toEqual([false, ['github.com/acme/shop'], ['github.com/my_org/']])
  })

  it('tells every repository from none', async () => {
    const { ruleValues } = await load()
    expect(ruleValues(null)).toEqual([true, [], []])
    expect(ruleValues([])).toEqual([false, [], []])
  })

  it('reads three parameters, from the one a query names', async () => {
    const { inRules } = await load()
    expect([...new Set(inRules(4).match(/\$\d+/g))]).toEqual(['$4', '$5', '$6'])
  })

  it('finds a key stored with capitals, as `covers` does', async () => {
    const { covers, inRules, ruleValues } = await load()
    const pool = d1(openD1())
    await pool.query('insert into repo_rules (pattern, created_by) values ($1, $2)', ['github.com/Example/App', 'x'])
    for (const rules of [['github.com/example/app'], ['github.com/example/*']]) {
      expect(covers(rules, 'github.com/Example/App')).toBe(true)
      const { rows } = await pool.query(`select repo from (select pattern as repo from repo_rules) x where ${inRules(1)}`, ruleValues(rules))
      expect(rows).toEqual([{ repo: 'github.com/Example/App' }])
    }
  })

  it('finds what the rules cover, and nothing without its values', async () => {
    const { inRules, ruleValues } = await load()
    const keys = ['github.com/acme/shop', 'github.com/acme/shop2', 'github.com/my_org/a', 'github.com/myxorg/a', 'github.com/my_org']
    const pool = d1(openD1())
    for (const key of keys) await pool.query('insert into repo_rules (pattern, created_by) values ($1, $2)', [key, 'x'])
    const found = async (values: unknown[]) => {
      const { rows } = await pool.query(`select repo from (select pattern as repo from repo_rules) x where ${inRules(1)}`, values)
      return rows.map((r: { repo: string }) => r.repo).sort()
    }
    expect(await found(ruleValues(null))).toEqual([...keys].sort())
    expect(await found(ruleValues(['github.com/acme/shop', 'github.com/my_org/*']))).toEqual(['github.com/acme/shop', 'github.com/my_org/a'])
    expect(await found(ruleValues([]))).toEqual([])
    expect(await found([null, null, null])).toEqual([])
  })
})
