# Use your team without the app

**You don't have to install AgentDeck.** A team server is enough on its own, wherever you host it. Claude (browser,
desktop, phone and Claude Code) can use the team's lessons, suggest new ones and show what it works on, and the web
console covers approvals, the board and people. Other MCP clients can point at `/mcp`; see the end of this page for what
sign-in allows.

The desktop app adds what needs your computer: running agents side by side on their own branches, the task queue, work
plans and reviewing changes.

**What the server needs:** claude.ai connects from Anthropic's servers, so it must have a **public HTTPS address** on
port 443 (the [Railway, Google Cloud and AWS scripts](../README.md#start-a-team-about-two-minutes) give you one). A
server only on your computer or office network works with Claude Code there, not with claude.ai.

## Connect (each person)

Open `https://your-server/connect` and follow it. In short:

1. claude.ai → **Connectors → Add → Add custom connector**, paste `https://your-server/mcp`, **Continue**, **Add**.
2. A page from your server opens. Paste your **invite code** and press **Connect**.

That is all. The sign-in renews itself. It ends after 30 days unused or 180 days in any case, or when an admin removes
you or you use a newer code in the AgentDeck app; then connect again with a new code. On Team and Enterprise plans an
owner adds the connector once and each person presses **Connect**.

Claude Code: `claude mcp add --transport http agentdeck https://your-server/mcp`, then `/mcp` → **Authenticate**.

Type the code only on your server's page, never into a chat.

**Who can connect:** only someone an admin gave a code to. The server's address alone opens nothing. A code is for one
person, works once and runs out after an hour; the sign-in it makes rotates on every renewal and ends when the person is
removed. The admin code is the exception: it does not expire, so keep it to yourself and change `TEAM_TOKEN` if it leaks.
Teams with single sign-on: the page above does not use it, so assistants need a code from the team's creator, and such a
sign-in lasts no longer than `OIDC_SESSION_DAYS`.

## Run a team this way (admin)

- **Your code** is the admin code the deploy script printed. Connecting with it, tick **Let this assistant invite and
  remove people** if you want to say "invite Dana" to Claude. Claude answers with a code to send to Dana.
- **The team console** at `https://your-server/board`: sign in with your code. It looks like AgentDeck and holds what the
  server does: the board, **Lessons** (approve what assistants suggest; it reaches nobody until then), **People** (invite,
  new codes, remove), **Tokens**, **Settings** (admins: accepted repositories, limits and token savers; the creator also
  who approves lessons and how long history is kept) and **Connect**. It works on a phone too. `/review` opens it on Lessons.
- **A new code** for someone who already joined: only with your admin connection ("make a new code for Dana").

## Put a server online with Claude's help

Paste this into a Claude chat:

```text
Help me put an AgentDeck team server online so my team can use it from claude.ai. I am not technical: one step at a time,
and tell me what I should see. The project is https://github.com/AmitNakash95/agentdeck (its server/ folder and
deploy/ scripts). Read docs/hosting.md and docs/connect.md there first. Tell me what each option costs and wait for my
yes before anything that costs money. Never ask me to paste passwords, tokens or invite codes into this chat.
When it is up, send me to https://<my server>/connect.
```

A server is put online by running one script on a computer, so this takes someone comfortable typing a few commands, or
Claude Code, which can run them for you. After that, nobody else needs a terminal.

## What a connected assistant can do

It reads and suggests lessons, lists who is working on what, and lists its own work. It cannot approve lessons, read
anyone's backups or work plans, or use the server's other functions. Only the admin box above adds inviting and removing.
Other clients that sign in from their own web address need it listed in `OAUTH_REDIRECTS` on the server.
