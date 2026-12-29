// The process entry of the lesson hooks: see hook.ts.
import '../safe-path'
import { runHook } from './hook'

const input = async () => {
  let raw = ''
  for await (const chunk of process.stdin) raw += chunk
  return raw
}

// A team reached over SSH keeps a tunnel open: an agent waits for its hook, so leave as soon as the work is done.
runHook({ argv: process.argv.slice(2), env: process.env, self: process.argv[1], cwd: process.cwd(), input }).then(
  (out) => process.stdout.write(out, () => process.exit(0)),
  (e: Error) => {
    // Never exit 2: that would block the agent because of our own failure.
    process.stderr.write(`AgentDeck lessons: ${e.message}\n`, () => process.exit(1))
  }
)
