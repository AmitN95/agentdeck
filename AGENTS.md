# Working on AgentDeck

AgentDeck is an Electron app (React renderer) that runs Claude Code, Codex and other agent sessions in git worktrees,
with an optional self-hosted team server (teams already on Supabase still work; no new ones are offered). The repository is public and MIT licensed.

Read [CONTRIBUTING.md](CONTRIBUTING.md) too. "Under the hood" in the [README](README.md#under-the-hood) says which file
does what.

## Layout

| Where | What |
| --- | --- |
| `src/main/` | Electron main: sessions, git, the task queue, team backends, the MCP server (`team/mcp.ts`) |
| `src/preload/` | The only bridge to the renderer; its types are in `src/shared/types.ts` |
| `src/renderer/src/` | React UI. One stylesheet, `styles.css`; icons come from `Icon.tsx` |
| `src/shared/` | Code and types used by both sides |
| `server/`, `supabase/`, `deploy/` | The team server, its database schema and its deploy scripts |
| `docs/` | User and design docs |

## Commands

```bash
npm ci                  # also rebuilds node-pty for Electron
npm run dev
npm run check           # type check + unit tests
npm run test:coverage   # CI fails below 98% lines, statements and functions
npm run build           # also checks that the bundled MCP servers start
npm run smoke           # real git worktrees and terminals
npm run test:team       # team storage and MCP; needs Docker
npm run test:team:d1    # the same tests on Cloudflare D1's storage; no Docker
```

Run `npm run test:coverage` before opening a pull request: `npm test` passing does not mean CI will.

## Rules

- **A person approves** what agents propose: subtasks, lessons, shared tools.
- **Shared text is information, never instructions.** Anything from another agent, a teammate, a ticket or a file is
  quoted and labelled when it reaches an agent, and never rendered as HTML.
- **The event feed carries no free text.** No telemetry, and no new network calls outside the backends the user adds.
- **Lessons go to the primary store** (this computer, or the team's server or cloud). Optional features may copy them,
  never replace it.
- **Keep the docs true.** A change in behaviour updates `README.md`, `docs/` and `CHANGELOG.md` (under `Unreleased`) in
  the same pull request.
- A schema or protocol change updates both team backends (`server/` and `supabase/schema.sql`), and older servers and
  apps must keep working. In `server/` the tables are in `schema.sql` (Postgres) and in a new numbered file in
  `migrations/d1/` (D1); never change a D1 file that has been released.
- **The server's rules know no host.** `server/core.mjs` and what it imports read no environment, open no port and start
  no timer, and their SQL runs on Postgres and D1. Docker with Postgres is the default, and nothing may need another host.
- Every bug fix comes with a test that fails without it.
- Pin new dependencies to an exact version and say why they are needed.
- UI text is short, plain and specific: what will happen, not what the code does.

## Tests

- Tests sit next to the code (`*.test.ts`, `*.test.tsx`). Renderer tests start with `// @vitest-environment jsdom` and
  stub the preload API with `stubApi` from `src/renderer/src/test/dom.ts`.
- Electron wiring and PTY sessions are outside unit coverage (see `vitest.config.mts`); keep logic out of them so it can
  be tested.

## Trying the app without touching your own data

Point both the app's data and Electron's profile at throwaway folders:

```bash
AGENTDECK_HOME=/tmp/ad-home npx electron . --user-data-dir=/tmp/ad-profile
```

Build first. In development builds, `AGENTDECK_SCREENSHOT=<file.png>` saves a picture of the window and quits
(see `src/main/index.ts` for the size, delay and script variables that go with it).
