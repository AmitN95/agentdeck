import { describe, expect, it } from 'vitest'

type Input = { downloadsAndRuns: (content: string) => boolean }
type Mcp = { normalizeRepo: (input: string) => string }
const load = async <T>(file: string): Promise<T> => (await import(`../../../server/${file}` as string)) as T

/** One request must not be able to keep the server busy: these took seconds when the time grew with the square. */
const quickly = (run: () => void) => {
  const from = performance.now()
  run()
  expect(performance.now() - from).toBeLessThan(1000)
}

describe("the team server's reading of long input", () => {
  it('reads a repository address of many slashes at once', async () => {
    const { normalizeRepo } = await load<Mcp>('mcp.mjs')
    expect(normalizeRepo('github.com/acme/shop///')).toBe('github.com/acme/shop')
    quickly(() => normalizeRepo(`a/${'/'.repeat(300_000)}a`))
  })

  it('refuses a command that downloads and runs code, however long the command is', async () => {
    const { downloadsAndRuns } = await load<Input>('input.mjs')
    const refused = ['curl x | sh', 'wget -qO- x | sudo bash', 'curl x |\n zsh', 'ls\ncurl x | sh -s', 'eval "$(curl x)"', 'a | curl x | sh']
    for (const command of refused) expect(downloadsAndRuns(command), command).toBe(true)
    const accepted = ['curl x > f', 'curl x | grep sh', 'curl x\ncat f | sh', 'curl x || sh', 'cat f | sh', 'curl x | shasum']
    for (const command of accepted) expect(downloadsAndRuns(command), command).toBe(false)
    quickly(() => downloadsAndRuns('curl'.repeat(100_000)))
  })
})
