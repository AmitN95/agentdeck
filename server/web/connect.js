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
for (const b of document.querySelectorAll('[data-copy]'))
  b.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(document.getElementById(b.dataset.copy).textContent)
    b.textContent = 'Copied'
    setTimeout(() => (b.textContent = 'Copy'), 1500)
  })
}
