/**
 * Windows looks for a program in the current folder before PATH, so a `git.exe` committed to a repository would run in
 * place of git. This variable turns that off. Every process AgentDeck starts imports this file first; terminals get
 * `userEnv()`, so your own shell behaves as before. Other systems ignore it.
 */
const NAME = 'NoDefaultCurrentDirectoryInExePath'
const ours = process.env[NAME] === undefined
if (ours) process.env[NAME] = '1'

/** The environment as it was, for what runs your commands. */
export function userEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  if (ours) delete env[NAME]
  return env
}
