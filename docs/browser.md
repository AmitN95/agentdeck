# Claude in the browser

Claude Code on the web and claude.ai chats can use your team: its lessons, and the list of who is on what. This needs a
self-hosted team server (Docker or a cloud deploy), not a Supabase team.

**Your server must be on a public HTTPS address.** Both connect from Anthropic's servers, so `localhost` and addresses on
your own network do not work, and claude.ai connects to port 443 only. AgentDeck never makes a server public for you. Before
you do, know that the whole team API is then on the internet, protected by its tokens. The [cloud deploys](../README.md#start-a-team-about-two-minutes)
give you HTTPS.

In AgentDeck, open **Team → your team → Connect agents outside AgentDeck → Show how to connect**, then pick **Claude Code on the web**
or **claude.ai chat**. Both use an agent token: it shows under your name, can only suggest lessons, and has
none of your rights.

## Claude Code on the web

1. Press **Choose a project…** and pick the project's top folder. AgentDeck writes three files into it:
   - `.claude/agentdeck-reporter.mjs`: the [hook reporter](events.md#agents-outside-agentdeck).
   - `.claude/settings.json`: hooks that run it, added beside any you have. They do nothing outside a cloud session.
   - `.mcp.json`: the team server as `agentdeck-team`, added beside any you have.
2. Commit and push them. They hold no server address and no token. A teammate's own Claude Code will ask whether to use
   `agentdeck-team`; without the variables below it does not connect.
3. In the cloud environment on [claude.ai/code](https://claude.ai/code), add the environment variables `AGENTDECK_URL` and
   `AGENTDECK_TOKEN` as AgentDeck shows them. **Anyone who uses that environment can read them.** To remove the token's
   access, remove the member it belongs to.
4. Under **Network access**, choose **Limited** and add your server's host to **Allowed domains**.

A session then shows in the team as **Claude Code session**, on **Claude Code on the web** (marked **web** in the sidebar), with its repository, branch,
model and state, and why it waits. A session on a ticket is given the ticket's lessons. The hook tells the agent it is
already listed, and how to read the project's lessons. If the server cannot be reached, the agent is told so at the start.

Good to know:

- Only sessions started with one repository read the project's settings and `.mcp.json`
  ([Claude Code docs](https://code.claude.com/docs/en/cloud-environments)).
- A reclaimed environment may not say the session ended. It drops off the list after four hours at most.
- Add the setup to the project again after an AgentDeck update to get the newer reporter.
- The hooks send the repository, branch, state, model and ticket id, never prompts, replies or code. What the agent saves
  with `save_lesson` is what it writes.

## Claude chat (claude.ai)

Add the server's `/mcp` address as a custom connector and sign in with your invite code: see
[Use your team without the app](connect.md). The app's **claude.ai chat** tab also offers a token to paste (**API key**,
sent as **Authorization: Bearer**) under your own name; it lasts 30 days.

## Not supported

- **ChatGPT**: not tried. The server's browser sign-in only returns to Claude and to programs on your computer unless
  `OAUTH_REDIRECTS` lists another address.
- **Chat history** from claude.ai or ChatGPT is not imported.
