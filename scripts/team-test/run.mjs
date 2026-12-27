// Bundles scripts/team-test/run.ts and runs it with Node (no native modules needed). An argument chooses the team server
// (see stacks.ts), like TEAM_TEST_SERVER.
import { build } from 'rolldown'
import { execFileSync } from 'node:child_process'

await build({
  input: 'scripts/team-test/run.ts',
  platform: 'node',
  external: [/^node:/],
  output: { file: 'scripts/team-test/.out.mjs', format: 'esm', codeSplitting: false }
})
const env = process.argv[2] ? { ...process.env, TEAM_TEST_SERVER: process.argv[2] } : process.env
execFileSync(process.execPath, ['scripts/team-test/.out.mjs'], { stdio: 'inherit', env })
