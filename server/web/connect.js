// How to connect an assistant: fills in this server's own address, on /connect and in the console.
{
const url = new URL('mcp', location.href).href
const set = (id, text) => (document.getElementById(id).textContent = text)
set('url', url)
set('cli', `claude mcp add --transport http agentdeck ${url}`)
set(
  'prompt',
  `Help me connect you to my team's AgentDeck server, one step at a time, in plain words. I am not technical.
The server's connector address is ${url}
1. Ask which Claude plan I have. Send me to https://claude.ai/customize/connectors (Team or Enterprise: an owner adds it under Organization settings > Connectors).
2. Add > Add custom connector, paste the address, Continue, Add.
3. A page from my team's server opens. I paste my invite code there. Never ask me to type the code, a password or a token into this chat.
4. Tell me to switch the connector on in a chat with the + button > Connectors.
5. Check it works by using the team_info tool, then ask which project I work on and show me my team's lessons for it.`
)
if (location.protocol !== 'https:') {
  const warn = document.getElementById('warn')
  warn.textContent = 'This server is not on a public HTTPS address, so claude.ai cannot reach it. Claude Code on this computer or network still can.'
  warn.hidden = false
}
/**
 * Copies what `code` shows, and says on the button whether it did. A page on plain HTTP has no clipboard: the browser's
 * older way is tried, and failing that the text is left selected with the keys to press.
 */
window.copyFrom = async (button, code) => {
  const label = (button.dataset.label ??= button.textContent)
  let copied = false
  try {
    await navigator.clipboard.writeText(code.textContent)
    copied = true
  } catch {
    getSelection().selectAllChildren(code)
    try {
      copied = document.execCommand('copy')
    } catch {
      // Left selected.
    }
    if (copied) getSelection().removeAllRanges()
  }
  const said = copied ? 'Copied' : /Mac|iPhone|iPad/.test(navigator.platform) ? 'Press ⌘C' : 'Press Ctrl+C'
  button.textContent = said
  document.getElementById('announce').textContent = copied ? 'Copied' : `Not copied. The text is selected: ${said.replace('Press', 'press')}.`
  clearTimeout(button.back)
  button.back = setTimeout(() => (button.textContent = label), copied ? 1500 : 6000)
}
for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', () => void window.copyFrom(b, document.getElementById(b.dataset.copy)))
}
