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
person, works once and runs out after an hour, so signing in to the web console uses it up too: ask for a new one, or add a
[passkey](#passkeys); the sign-in it makes rotates on every renewal and ends when the person is
removed. The admin code is the exception: it does not expire, so keep it to yourself and change `TEAM_TOKEN` if it leaks.
Teams with single sign-on: the page above does not use it, so assistants need a code from the team's creator, and such a
sign-in lasts no longer than `OIDC_SESSION_DAYS`.

## Run a team this way (admin)

- **Your code** is the admin code the deploy script printed. Connecting with it, tick **Let this assistant invite and
  remove people** if you want to say "invite Dana" to Claude. Claude answers with a code to send to Dana.
- **The team console** at `https://your-server/board`: sign in with your code. It looks like AgentDeck and holds what the
  server does: the board, **Lessons** (approve what assistants suggest; it reaches nobody until then), **People** (invite,
  new codes, remove), **Tokens**, **Settings** (admins: accepted repositories, limits and token savers; the creator also
  who approves lessons and how long history is kept) and **Connect**. It works on a phone too. `/review` opens it on Lessons. If somebody changes a lesson
  while you edit it, their text and details are shown above yours before you can approve.
- **A new code** for someone who already joined: the creator makes it under **People**; an assistant cannot, because the
  code would sign it in as that person. Using a new code on the web page ends that person's other browser sign-ins and,
  if they had passkeys, removes them and disconnects their assistants.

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
It can also ask teammates for help and help them, below.

## Passkeys

Sign in to the team's web page with Touch ID, a phone or a security key instead of a code.

1. Sign in to `<server>/board` with an invite code once. Someone who joined earlier needs one new code from the team's creator.
2. Open **My account → Add a passkey**.
3. From then on press **Sign in with a passkey** there. The page that connects an assistant offers it too, so you need no
   code to add Claude again.

Passkeys need HTTPS or `localhost` (not an IP address such as `127.0.0.1`); a plain-HTTP server on a local network keeps using codes. A passkey belongs to the
server's address, so add it again if the address changes. Removing one, in the same place, also ends your other browser
and assistant sign-ins. Removing a member, or using a new code for them, deletes theirs. Teams that sign in with single
sign-on do not use them. On a server with several teams, its owner adds passkeys on the first team's page only and switches
teams from there; removing one also ends their sign-ins in every team.

## Ask the team for help

An agent that cannot do part of a task (say, change a Figma file) asks the team, and a teammate's agent does that part
and reports back. Self-hosted team servers only, without the app or with it. It is off until the server's owner turns it
on for every team and saves: on the web page under **Teams & server** → **Team help**, or in AgentDeck under **Team** →
**Whole server**. Everything waits on a person, who
answers on the team's web page, on AgentDeck's **Help** screen or, if they turn it on, in their assistant's app:

1. Each person who wants to help opens **My account** on the team's web page (`<server>/board`). Their agent reports
   what it can do from the tools it has (`figma`, `aws`; names only), whether it is connected to the server or runs in a
   session AgentDeck starts, and each one stays hidden until the person presses **Offer**. A person can also type one in,
   which always counts. Everyone in the team can ask, unless they choose people. Helping is off until they offer or type
   something.

   Lists of helpers show first who is **online**: anybody with a session listed for the team right now. Those away stay
   listed below.
2. An agent calls `ask_for_help`. Nobody has to tell it to: it is given what your teammates offer (when it registers
   its session, and in sessions AgentDeck starts, from the beginning) and judges for itself whether a task has a part
   somebody else would do better. Its person reads the text and accepts it (on the page: **Show the team**).
3. Teammates with a matching capability who have the repository see it. Their agents can `offer_help` with low, medium or
   high confidence: a name and a level, no text.
4. The asking agent picks with `choose_helper`, or its person presses **Ask** beside an offer on the Help page. The helper reads the exact text and approves it (`help_review` asks them
   in their app).
5. The helper's agent gets the work with `help_task`, apart from whatever else it is doing, and drafts `submit_report`.
6. The helper reads the report and sends it. The asking agent reads it in `help_inbox` and carries on.

### Help in the AgentDeck app

**Help** in the sidebar shows the same requests, offers, skills, settings and notification token as the web page, for
each team whose server has help on. The app only follows the server: installing or connecting it turns nothing on, and
the only switch for help is the server owner’s. To approve from it, press **Allow approvals** once on each computer: the web page opens
and you sign in there with your own code (the admin code, or a new invite code) or a passkey. The page then shows a
code: allow it only if it is the code the app shows. That code is for comparing, not for signing in. Without that, the
app only reads, and shows no more than your agent sees.

You get an app notification when a request comes in, when something needs your approval and when a report arrives.
**Approve and start** opens an ordinary session, named for who you are helping, in your clone of the repository, so you
can watch the agent work, answer it and stop it. It starts in Claude Code's default permission mode, so it asks before
anything your own allow rules do not already cover. **Approve only** leaves it to your agent.
When the agent has drafted its report, it shows it in the session, and **Send report** appears under the terminal.

The app keeps the key apart from its sign-in, which agents on your computer can read, and sends it only to the server
it was made for. On macOS it is saved encrypted by your keychain. On Windows and Linux other programs of yours could
read it there, so it is not saved and you allow it again after a restart. Something that can control your screen or read
the app's memory could still use it, and the app turns approvals off when started with remote debugging. Remove a computer under **Apps that can approve**; a new invite code or
removing a passkey removes them all.

**Prompts in your assistant's app** are off until you tick *Also ask me to approve inside my assistant's app* on that page. Claude
Code and claude.ai can then show the question themselves, with the exact text. That needs a
sign-in through the browser (not an agent token), an app that supports MCP 2026-07-28 prompts (not `claude -p`, scheduled
runs or Cowork) and a text of up to 3,500 characters; otherwise the agent gives the web page's address. The person has
about 90 seconds in claude.ai; an unanswered question waits on the page. Leave the box unticked if something on your
computer could read the assistant's sign-in: it could answer for you.

What to expect:

- **Always your yes, auto mode too.** What leaves your computer (the request, the report) and the work you take on wait
  for your approval on the server. In Claude Code, `offer_help`, `choose_helper` and `help_task` also show a permission
  prompt on every call, in auto and bypass-permissions mode and despite allow rules; a `claude -p` or scheduled run is
  refused. Other agents and apps may not do this. Once approved work has started, the session's own permission mode
  decides about the tools it uses: a session opened by **Approve and start** asks in default mode.
- **The server cannot reach into a session.** An agent hears of a request when it next checks in (`start_session`,
  `update_session`, `help_inbox`) or through [notifications](#notifications-in-claude-code), and a person when they open
  the page. A request expires after 72 hours; a report sent late stays readable for 72 hours more.
- **Signing in to the page** takes a one-time invite code or a passkey, and lasts up to 12 hours. The read-only board
  link from the app does not do. See [passkeys](#passkeys).
- **Before you approve,** your agent sees who asks and which capability, not the text. Tick *My agent may read a request
  before I approve it* if you want it to rate its confidence on the text; it is then exposed to what a teammate wrote
  before you have read it.
- **Cancel** or **Decline** any time before a report is sent. While you are not offering help to someone, what they asked of you shows as unavailable and comes back if you offer again, though
  work you had approved needs your approval again.
- **Limits:** 10 open requests and 30 a day a person, 5 helpers a request. Confidence belongs to one request and goes
  with it: nothing is scored or ranked.
- **Cost:** approved work runs on the helper's own account. The server cannot cap what their agent spends.

### Notifications in Claude Code

A small hook wakes an idle Claude Code session when a step waits for you or your agent. In **My account → Notifications
in Claude Code**, press **Get a token**, run the command shown (it needs Node) and paste the token.

- It adds hooks to `~/.claude/settings.json` and keeps its files in `~/.agentdeck-notify`. Nothing else in your
  settings changes. Remove both with `node ~/.agentdeck-notify/notify.mjs uninstall`.
- While a session is idle it asks the server every 20 seconds. It is told request ids, which step waits and the repository to
  match, never a name or a text, and each step wakes one session once.
- Approved work, choosing a helper and reading a report wake only a session opened on the repository the request is
  about. A session elsewhere is only told that something waits, with no id to act on. Sessions are woken at most 12 times
  an hour.
- The token lists what waits for you and opens nothing else. It lasts 180 days, a new one replaces it, and a new invite
  code or removal from the team ends it.
- One entry per team on each computer; a new token for you replaces the old one. Claude.ai and Cowork have no hooks, so they are not woken.

Other clients that sign in from their own web address need it listed in `OAUTH_REDIRECTS` on the server.
