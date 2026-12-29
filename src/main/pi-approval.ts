/**
 * Pi (Atomic Chat's agent) runs every command without asking. This extension, written into each session's Pi folder,
 * makes it ask first: for a shell command, and for a change to a file outside the worktree. Where nobody can be asked,
 * the call is refused.
 */
export const PI_APPROVAL = `// Written by AgentDeck.
import { lstatSync, realpathSync } from 'node:fs'
import { join, relative, resolve, sep, isAbsolute } from 'node:path'

const ONCE = 'Allow once'
const ALWAYS = 'Allow all commands in this session'
const NO = 'No'

// Where a path really leads: links are followed, and one that leads nowhere counts as outside.
function inside(cwd, path) {
  if (typeof path !== 'string' || /^[~@]/.test(path)) return false
  try {
    const root = realpathSync(cwd)
    const parts = relative(resolve(cwd), resolve(cwd, path)).split(sep)
    if (parts[0] === '..' || isAbsolute(parts[0])) return false
    let at = root
    for (const part of parts) {
      at = join(at, part)
      let link
      try {
        link = lstatSync(at).isSymbolicLink()
      } catch {
        return true
      }
      if (link) {
        at = realpathSync(at)
        if (at !== root && !at.startsWith(root + sep)) return false
      }
    }
    return true
  } catch {
    return false
  }
}

const shown = (s) => String(s).replace(/[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]/g, '?')

export default function (pi) {
  let commands = false
  pi.on('tool_call', async (event, ctx) => {
    const { toolName: tool, input } = event
    const command = tool === 'bash' || tool === 'powershell'
    if (command ? commands : !(tool === 'write' || tool === 'edit') || inside(ctx.cwd, input.path)) return
    const refused = { block: true, reason: 'Not approved by the person. Do not try to get the same result another way: say what you wanted to do.' }
    if (!ctx.hasUI) return refused
    const what = command ? 'Run this command?\\n\\n' + shown(input.command) : 'Change a file outside the worktree?\\n\\n' + shown(input.path)
    const choice = await ctx.ui.select(what, command ? [ONCE, ALWAYS, NO] : [ONCE, NO])
    if (choice === ALWAYS) commands = true
    else if (choice !== ONCE) return refused
  })
}
`
