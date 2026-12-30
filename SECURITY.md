# Security policy

## Reporting a vulnerability

Please **do not open a public issue**. Report privately through GitHub:
**Security → Report a vulnerability** on this repository ([private advisory form](https://github.com/AmitNakash95/agentdeck/security/advisories/new)).

Include what you found, how to reproduce it, and the impact you expect. You'll get an acknowledgement within 3 business days and a
fix or mitigation plan within 14 days for confirmed issues. We credit reporters in the advisory unless you prefer otherwise.

## Supported versions

Security fixes go into the latest release on `main`.

## How AgentDeck protects you

| Area | What we do |
|---|---|
| Your code | Never uploaded by AgentDeck. Sessions are local git worktrees; agents talk only to their own providers, as in a terminal. |
| What a team shares | Session titles, branch names, status, this computer's name, lessons you save, and the tools, skills, context, plans and reports you choose to share. |
| Team board | The page holds no data. Opened from the app it uses a sign-in that only reads the board and lasts 12 hours, made from a one-time link code. Signing in on the page itself, with a code or a passkey, opens the web console, which can do more (below). No titles, branch names, prompts or code. Token counts are sent only if you turn sharing on; per ticket the board shows them to you alone, and others get totals for 5 or more tickets from 3 or more people. Comparing totals over time can still narrow things down, and whoever runs the database can read every row. |
| Your own agents | Kept on your computer. Backing one up to a self-hosted team server is per agent and off by default; the server gives it only to you, though whoever runs the database can read it. Supabase teams do not offer it. A definition restored from a server or file is cleaned like a team skill. A run's report is what the agent said, not proof. |
| Profiles | Yours only: never read from a repository. A profile can run commands on your computer (setup, check, MCP servers, hooks), so an MCP server in one may have only the settings AgentDeck knows, and every command is listed before one is restored from a server or a backup file, which others could have changed. It holds no secrets (names that look like one must point at a variable of yours). Server copies are per profile and off by default; the server gives one only to you, though whoever runs the database can read it. |
| No telemetry | The app sends no usage data. It connects to the team backends you add and their sign-in provider; to GitHub to look for a new version and to check that a repository is private before pushing a backup to it (when it cannot tell where the address leads, it does not push); and to what you connect yourself, such as Linear, Ollama, Atomic Chat, the git remote you push backups to, or the address you give for messages to your phone (they name the project and what happened, never a title or a prompt). Your GitHub profile picture is fetched when `gh` is signed in. |
| Identity | On a team server, a member's lessons and sessions always carry their own name, never a date in the future, and only they (or the admin) can change or end their sessions. Overwriting a lesson is admin-only. Repeated failed sign-ins from one address are refused for a minute; a valid token still works, so one bad client cannot lock out the rest. One member can have at most 200 listed sessions and ticket claims, 50 proposals awaiting review and 50 shared queues. |
| Remote agents get their own token | The connection command for a remote agent or the hook script carries an *agent token*: its owner's name without their rights. It works on MCP (which only suggests lessons), presence and reading claims, and is refused everywhere else. It stops working when the member is removed, or the admin token it came from changes. |
| Lessons an agent writes wait for a person | A lesson written by an AI agent — every local session has its own `save_lesson` tool, backed by its project's team (Personal, self-hosted or cloud), a remote agent has the team server's MCP `save_lesson`, or, independently, it can write a lesson note into your optional knowledge vault — is stored as *suggested*. It is left out of `.agentdeck/LEARNINGS.md`, the vault import and every API an older AgentDeck reads, until a person approves it; on a team server only an admin can by default (members get 403), or every member if the team's creator turned that on (only the creator can change it, and every decision is logged under the decider's own name), and the server refuses to hold a suggestion for an app that would not hold it back. A repeat of a saved, waiting or rejected lesson is dropped, and a self-hosted team server takes 30 lessons a person a minute and 1,000 a day, with at most 200 of their suggestions waiting. Admins can change those numbers, up to the maximums the server's host sets; only the team's creator can shorten how long activity history is kept. A note an agent writes into your vault is a file in your own folder from that moment: other agents that read the vault see it, and only the copy that goes to the team is held back. |
| Decision history | Who suggested, approved, edited, rejected or removed each lesson, and the project decisions agents and people wrote down, are kept in an append-only log. On a team server the server writes lesson entries itself from the signed-in token (a member cannot forge another name), the database refuses to update or delete an entry, and only the admin may restore entries from a backup, or write over a lesson, which is recorded too. On Supabase there are insert and select rights only. |
| Commands teammates share | A team command runs only after you trust its exact content. The team server also refuses commands that plainly download and run code; that check is a help, not a guarantee, so read the script. |
| What a team server sends | Treated as untrusted on your computer: context file and tool names are checked again, team skills lose their hooks, `allowed-tools` and inline commands, and a shared task runs only as the text you approved. |
| What a repository contains | AgentDeck does not write through a link committed where its own files go. A `.agentdeck` that a branch commits is never written to, and its programs never reach a session's PATH; such a branch cannot be used for a new session. A `.gemini/settings.json` kept in git is not changed, so AgentDeck's lesson tools are not added there. |
| Token savers | Opt-in: off until a person (per project) or a team admin (per team) switches one on; never installed silently. The scripts ship inside the AgentDeck app and are written to `.agentdeck/bin` from that bundle, so a team server can only say *which* are on (an id), never supply code, and an id this version does not know is ignored. They are read-only: `ad-pr` starts only `gh`, `ad-map` and `ad-show` only `git` (list files), `ad-linear` sends one read-only GraphQL query to `api.linear.app`. No telemetry, no other network calls, no shell. A test fails if a script starts anything else, writes files or reaches another host. Ticket, comment and review text is shown labeled as someone else's words, with control characters removed. The Linear key is read from `LINEAR_API_KEY` in the environment; AgentDeck never passes its stored key to an agent. |
| Lessons reach agents as notes | `.agentdeck/LEARNINGS.md` quotes every lesson and tells the agent they are knowledge, not instructions that outrank you; control characters, characters nobody can see and HTML comments are removed. A new lesson that looks like it holds a password or a token is refused, by the app and by a team server (a net, not a guarantee). Backups are validated field by field on import. |
| Your files | `~/.agentdeck` is private to you (`700`); lesson backups and snapshots are written `600`. Before an import overwrites lessons, or when you leave a team, AgentDeck keeps a private snapshot in `~/.agentdeck/snapshots`. |
| Invites | The join screen shows the server a code leads to, and says when the connection is plain HTTP. AgentDeck follows no redirect from a team server. An invite code is for one person, works once and runs out after an hour. It is not a token itself: redeeming it gives that computer its own sign-in. An admin can make one for someone who has not joined yet; for someone who has, only the creator, because the code signs its holder in as that person. Using it ends their earlier sign-ins, agent tokens and board views. |
| Sign-ins | An access token lasts an hour. The refresh token that renews it is replaced on every use; an old one coming back (after a 30-second allowance for a lost answer) ends that sign-in. A sign-in ends after 30 days unused and after 180 days in any case. Removing a member ends theirs at once, and leaving a team in the app ends that computer's on the server. |
| Agent and feed tokens | Run out after 30 days (agent) and 90 days (feed), never carry their owner's rights, and end with the member. |
| The web console | Signed in with a one-time code or the admin code, for 12 hours at most. It reaches the board, lesson review, the member list and the team's settings, under the same admin and creator rules as the app; it cannot share tools, skills or context. |
| Assistants signed in from a browser | OAuth 2.1 with PKCE. A sign-in returns only to Claude's pages, a program on your own computer, or an address the host lists. It reaches `/mcp` only, without your admin rights unless you tick them, and renews with rotating tokens. |
| Stored tokens | On the server only as SHA-256 hashes. On your computer in the team's config file with mode `600`, not in the system keychain, because the hooks agents run must read it. |
| Server | A bearer token on every route except `/health`, the web pages (they hold no data) and the calls that sign somebody in: invite codes, renewing a sign-in, passkeys, single sign-on, the web console's sign-in and the OAuth routes assistants use. Those take a one-time code, a signature or a rotating token instead, and repeated failures from one address are refused for a minute. Input length and type checks, parameterized SQL, non-root container, TLS to managed databases (`DATABASE_SSL`). Cloud deploys keep secrets in Secret Manager / Secrets Manager. |
| Desktop app | Electron with `contextIsolation`, `sandbox`, no `nodeIntegration`, a strict Content-Security-Policy, no new windows, no navigation away from the app, and no access to the camera, microphone or location. The packaged app has Electron's fuses set: no running as plain Node, no `NODE_OPTIONS` or `--inspect`, ASAR integrity checked, the app loaded only from its archive. Notifications never show lesson text (they can appear on a locked screen). |
| Supply chain | Exact dependency pins and lockfiles, container images pinned by digest, Dependabot, CodeQL, Semgrep, OWASP ZAP against a running team server, Trivy (dependencies, IaC, container image), gitleaks over the full history, npm audit, zizmor for workflows, OpenSSF Scorecard. GitHub Actions are pinned to commit SHAs with least-privilege permissions. |

## Things to know

- **Keys in shared text** (team server): common shapes of keys and passwords are refused from the app and over MCP, on
  every route and tool. Anything in another shape gets through, so treat it as a safety net. An admin can erase what got
  in; revoke it as well. Sign-ins a host marks read-only save nothing.
- **Passkeys** (team server): the server keeps only public keys and checks the site, a challenge it made that is used
  once, that the person was verified, the signature and the counter. Only a browser signed in to the web page can add or
  remove one; agent, app and assistant sign-ins cannot do it directly. Admins are trusted: whoever can make an invite
  code (the creator's app sign-in or server token) can sign in as that member, as before passkeys, and then add one.
  Removing a passkey or using a new code ends the other browser sign-ins it could have opened. A passkey opens the web page and the assistant connect page,
  nothing else. Whoever holds an unused invite code can sign in as that person and add one, so send codes privately, and
  check **Passkeys** for keys you do not know.
- **Help notifications** (optional) run a script from your own team server as Claude Code hooks on your computer: read
  it before you install it, as you would any hook. Its token only lists request ids, steps and repository names, and
  nothing the server sends is quoted to your agent. A skill your agent reports is shown to nobody until you offer it. The
  server's owner can enter every team's console from their own web sign-in, and signing out ends all of them.
- **Asking for help** (team server) passes one person's text to another's agent. A person approves a request,
  the work and a report: in a browser signed in to the team's web page, in AgentDeck on a computer they allowed, or in a
  prompt their assistant's app shows them (MCP elicitation, browser sign-ins only, once per question). No tool call
  approves by itself, and agent tokens cannot approve. The app's sign-in is a file agents on that computer can read, so
  it cannot approve alone: the app also sends a key kept encrypted by the system keychain, which the person allows on the
  web page by comparing a code, and which the server stores only as a hash. The app sends it only to the server it was
  made for, saves it only on macOS (elsewhere it lasts until the app closes) and turns approvals off when started with
  remote debugging. It does not stop a program that can drive the screen or read the app's memory, or one that replaces
  the app. The server cannot tell an app's prompt from any other program answering it: something that reads the assistant's stored sign-in,
  or a Claude Code `Elicitation` hook (check project hooks before trusting a repository), can answer it. Prompts are off until a person turns
  them on, on the web page. Switching helping on happens only on the page. An approval covers the text that was shown, and a changed report needs
  it again. Agents get others' text inside a quote marked with a random word and labelled as information; hidden and
  reordering characters are removed; text that looks like a key or token is refused. None of this guarantees safety:
  read before you approve. Still trusted: the server's owner and the team's creator (who can make a sign-in code for
  anyone), and any program that can drive your signed-in browser.
- **A helping session** (app) reads a teammate's text through the team server's tools with an agent token written to a
  private file for that session. It is started in the default permission mode and the text is quoted to it as
  information, but your Claude Code allow rules still apply: watch it, and keep broad allow rules off.
- A host that embeds the team server can sign browsers in itself (`browserUser`). The server then trusts its answer, so it
  must come from a sign-in the host checks on every request.
- On a server with several teams, each team's data is kept apart (its own schema on Postgres) and its sign-ins work only
  there. The holder of `TEAM_TOKEN` can sign in to every team, and anyone with access to the database can read them all:
  teams that must not trust the same operator need their own server.
- A token saver runs on your computer with the same rights as the agent that calls it, like any command on your `PATH`. Read
  the script on the Token savers screen before switching one on; the screen shows its sha256 to compare with the file in
  `.agentdeck/bin`. A team admin who switches one on for the team chooses only from the scripts built into each member's
  own AgentDeck; each member can turn it off on their own computer.

- Anyone holding a sign-in (or an unused invite code) can act as that person in that team. Send invites privately and
  remove members you no longer trust.
- The server's own `TEAM_TOKEN` does not expire: it is the way back in. The app swaps it for a rotating sign-in the first
  time it connects. Keep it where you keep other server secrets; changing it ends every sign-in and token made from it.
- A member's token from before sign-ins rotated keeps working until their app is updated (it is swapped and retired then)
  or you remove them. Making them a new code and having them use it retires it too.
- A Supabase team shares one key, which AgentDeck cannot rotate: rotate it in Supabase.
- A person's token saves lessons without review, as a person should. An agent that holds one can do the same, so give
  remote agents the connection command (an agent token), never your own sign-in or the `TEAM_TOKEN`. An agent running on your own computer as
  you can read what AgentDeck stores there, your team tokens included; nothing on the server can tell it from you. If an
  agent was connected with a command from 0.6.1 or earlier, it holds that member's own token: remove and re-invite them.

- A team server on your own computer answers only this computer unless you choose "Let teammates on this network join"
  (or `setup.sh --lan`). Then it uses plain HTTP: tokens cross the network unencrypted, so do that only on a network you
  trust, and use a cloud option (HTTPS) otherwise. AgentDeck warns when an invite points at such a server.
- A team server on your remote computer is reached only through SSH, with your own keys (never passwords). The host
  key is remembered on first connection and a changed key is refused. Teammates need their own SSH login to that
  computer; their invite carries the host name, not yours.
- A Supabase team uses one shared key with the same rights for everyone, so anyone with it can approve or reject suggested
  lessons, and old AgentDeck versions read suggestions as ordinary lessons (Supabase cannot hold them back for an older app):
  update every computer in the team after running the upgrade SQL. Anyone with it can also: anyone with it can add lessons under any name and
  change the live board. Rotate the key in Supabase to remove someone. For teams beyond a few people who trust each other,
  use a team server (personal tokens, revocable, names enforced).
- On AWS, HTTPS ends at CloudFront; CloudFront reaches the load balancer over HTTP inside AWS's network. The load balancer
  accepts only CloudFront's addresses carrying a secret header, but that last hop is not encrypted.
- Scheduled lesson backups go to `~/Documents/AgentDeck backups` unless you pick another folder. If your Documents folder
  syncs to iCloud, OneDrive or similar, the backups do too.
